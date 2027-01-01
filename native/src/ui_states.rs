//! Run the real view and poll loop. Only the worker ends of the channels are simulated.
use super::*;
use local_media::{Kind, LocalMedia};
use rune::{Env, Runtime};
use std::time::Instant;

const ORIGIN: &str = "https://studio.example";
struct AppTest(Runtime<State>);

impl AppTest {
    fn new(size: (f32, f32)) -> Self {
        let mut rt = Runtime::new(
            State::default(),
            view,
            size,
            Env {
                system_dark: false,
                scale: 1.,
            },
        );
        rt.poll = Some(poll);
        rt.frame(0.);
        Self(rt)
    }
    fn frame(&mut self) {
        self.0.frame(1. / 60.);
    }
    fn click(&mut self, key: &str) {
        self.0.update(|_, tx| tx.scroll_into_view(key));
        self.frame();
        self.0.settle_all();
        self.frame();
        let (x, y) = self.0.find(key).unwrap_or_else(|| panic!("missing {key}"));
        self.0.pointer_down(x, y);
        self.0.pointer_up(x, y);
        self.frame();
    }
    fn check(&self, present: &[&str], absent: &[&str]) {
        for (keys, expected) in [(present, true), (absent, false)] {
            for &key in keys {
                assert_eq!(self.0.find(key).is_some(), expected, "{key}");
            }
        }
    }
    fn text(&self, fragment: &str) {
        assert!(
            self.0
                .elements()
                .iter()
                .any(|e| !e.exiting && e.text.as_deref().is_some_and(|t| t.contains(fragment))),
            "missing text {fragment}"
        );
    }
    fn edit(&mut self, change: impl FnOnce(&mut State)) {
        change(&mut self.0.state);
        self.0.invalidate();
        self.frame();
    }
    fn pending(&mut self) -> mpsc::Sender<connection::Event> {
        let (send, recv) = mpsc::channel();
        self.edit(|s| {
            s.address = TextEdit::new(ORIGIN);
            s.connected_origin = ORIGIN.into();
            s.connect_receive = Some(recv);
            s.connect_cancel = Some(Arc::new(AtomicBool::new(false)));
        });
        self.check(&["disconnect"], &["connect"]);
        send
    }
    fn connection(&mut self) {
        self.check(
            &["studio-native", "check", "connect", "address"],
            &["disconnect", "local-review"],
        );
        self.click("address");
        self.0.paste(ORIGIN);
        self.frame();
        assert_eq!(self.0.state.address.text, ORIGIN);
        for (address, result, expected) in [
            (ORIGIN, Ok(()), "advertises"),
            (
                ORIGIN,
                Err("Discovery unavailable".into()),
                "Discovery unavailable",
            ),
            ("https://old.example", Ok(()), "Address changed"),
        ] {
            let (send, recv) = mpsc::channel();
            self.edit(|s| {
                s.receive = Some(recv);
                s.waiting = true;
            });
            self.text("Checking…");
            send.send((address.into(), result)).unwrap();
            self.frame();
            self.text(expected);
            assert!(!self.0.state.waiting);
        }
        let worker = self.pending();
        let flag = self.0.state.connect_cancel.clone().unwrap();
        self.click("disconnect");
        assert!(flag.load(Ordering::Acquire));
        assert!(
            worker
                .send(connection::Event::Failed("late failure"))
                .is_err()
        );
        self.text("Disconnected");
        self.pending()
            .send(connection::Event::Failed("Permission denied"))
            .unwrap();
        self.frame();
        self.text("Permission denied");
        self.check(&["connect"], &["disconnect"]);
        for expired in [false, true] {
            let expiry = Instant::now() + Duration::from_secs(if expired { 0 } else { 1800 });
            self.pending()
                .send(connection::Event::Connected(
                    connection::Session::fixture(expiry),
                    "Sample project".into(),
                ))
                .unwrap();
            self.frame();
            if expired {
                self.text("Connection expired");
            } else {
                self.text("Connected to Sample project");
                self.check(&["disconnect"], &["connect"]);
                self.edit(|s| s.address = TextEdit::new("https://other.example"));
                self.text("Address changed");
            }
            assert!(self.0.state.connection.is_none());
            self.check(&["connect"], &["disconnect"]);
        }
    }
    fn select(&mut self) -> mpsc::Sender<(u64, Result<LocalMedia, &'static str>)> {
        let (send, recv) = mpsc::channel();
        self.edit(|s| {
            s.media_seq += 1;
            s.media_receive = Some(recv);
        });
        self.check(&["media-cancel"], &["review-browse"]);
        send
    }
    fn load(&mut self, kind: Kind) {
        let name = if kind == Kind::Audio {
            "sample.wav"
        } else {
            "sample.mov"
        };
        let worker = self.select();
        worker
            .send((
                self.0.state.media_seq,
                Ok(LocalMedia {
                    path: PathBuf::from("/nonexistent").join(name),
                    name: name.into(),
                    kind,
                    preview_start: 0.,
                }),
            ))
            .unwrap();
        self.frame();
        self.text(name);
        self.check(
            &["media-back", "media-toggle", "media-forward", "media-close"],
            &["media-cancel"],
        );
    }
    fn selection(&mut self) {
        self.click("review-open");
        self.check(
            &["local-review", "review-back"],
            &["studio-native", "media-toggle"],
        );
        self.text("Drop one local");
        let worker = self.select();
        self.click("media-cancel");
        self.text("File check cancelled");
        assert!(worker.send((0, Err("late"))).is_err());
        self.select().send((0, Err("stale"))).unwrap();
        self.frame();
        self.text("File check cancelled");
        let worker = self.select();
        worker
            .send((self.0.state.media_seq, Err("Unavailable file")))
            .unwrap();
        self.frame();
        self.text("Unavailable file");
        self.check(&[], &["media-cancel", "media-toggle"]);
        let pending = self.select();
        self.click("review-back");
        assert!(pending.send((0, Err("late"))).is_err());
        self.check(&["studio-native"], &["local-review"]);
    }
    fn audio(&mut self) {
        self.click("review-open");
        self.load(Kind::Audio);
        self.text("Audio file");
        self.check(&[], &["clip-save", "audio-level"]);
        self.edit(|s| s.audio_panel = Some(AudioPanel::Unavailable("No waveform")));
        self.text("No waveform");
        self.edit(|s| s.audio_panel = Some(AudioPanel::Ready(audio_visual::Envelope::fixture())));
        for (key, title) in [
            ("audio-waveform", "Waveform"),
            ("audio-still", "Still"),
            ("audio-level", "Level"),
        ] {
            self.click(key);
            self.selected(key, title);
        }
        self.0.set_system_reduced_motion(true);
        self.frame();
        self.selected("audio-still", "Still");
        self.click("audio-waveform");
        assert!(
            self.0.state.audio_treatment == audio_visual::Treatment::Level,
            "disabled waveform changed preference"
        );
        self.0.set_system_reduced_motion(false);
        self.frame();
        self.selected("audio-level", "Level");
        self.click("media-close");
        self.text("original file is unchanged");
        self.check(&[], &["audio-level", "media-toggle"]);
        self.click("review-back");
    }
    fn selected(&self, key: &str, title: &str) {
        let label = format!("{title}, selected");
        assert!(
            self.0.elements().iter().any(|e| !e.exiting
                && e.key.as_deref() == Some(key)
                && e.label.as_deref() == Some(&label)),
            "{title}"
        );
    }

    #[cfg(target_os = "macos")]
    fn export(&mut self) {
        self.click("review-open");
        self.load(Kind::Video);
        self.check(&["clip-save", "clip-start", "clip-end"], &["audio-level"]);
        self.click("clip-save");
        assert!(self.0.state.clip_status.is_empty());
        self.click("clip-start");
        self.text("Wait for the video");
        for result in [
            Err("Cancelled"),
            Err("Write failed"),
            Ok("excerpt.mov".to_string()),
        ] {
            let (send, recv) = mpsc::channel();
            let flag = Arc::new(AtomicBool::new(false));
            self.edit(|s| s.clip_job = Some(clip::ExportJob::fixture(recv, flag.clone())));
            self.check(&["clip-cancel"], &["clip-save", "review-browse"]);
            if result == Err("Cancelled") {
                self.click("clip-cancel");
                self.text("Cancelling clip export");
                assert!(flag.load(Ordering::Acquire));
            }
            let expected = result.as_ref().map_or_else(|e| *e, |_| "Saved excerpt.mov");
            send.send(result).unwrap();
            self.frame();
            self.text(expected);
            self.check(&["clip-save", "review-browse"], &["clip-cancel"]);
            assert_eq!(
                self.0.state.media_source.as_ref().unwrap().name,
                "sample.mov"
            );
        }
        self.click("media-close");
        self.check(&[], &["clip-save", "media-close"]);
    }
}
macro_rules! window {
    ($name:ident, $size:expr) => {
        mod $name {
            use super::*;
            #[test]
            fn connection() {
                AppTest::new($size).connection();
            }
            #[test]
            fn selection() {
                AppTest::new($size).selection();
            }
            #[test]
            fn audio() {
                AppTest::new($size).audio();
            }
            #[cfg(target_os = "macos")]
            #[test]
            fn export() {
                AppTest::new($size).export();
            }
        }
    };
}

window!(minimum_window, (640., 500.));
window!(default_window, (780., 580.));

/// Opt-in timing observations. Never treat headless frame work as presentation time.
#[test]
#[ignore = "local performance replay, no timing threshold"]
fn review_replay() {
    for size in [(640., 500.), (780., 580.)] {
        let mut app = AppTest::new(size);
        for iteration in 0..20 {
            let start = Instant::now();
            app.selection();
            let selection = start.elapsed();
            let start = Instant::now();
            app.audio();
            let audio = start.elapsed();
            let state = &app.0.state;
            assert!(!state.review_mode);
            assert!(state.media.is_none() && state.media_source.is_none());
            assert!(state.audio_panel.is_none() && state.media_receive.is_none());

            let mut frames = [0_u128; 60];
            for elapsed in &mut frames {
                let start = Instant::now();
                app.frame();
                *elapsed = start.elapsed().as_nanos();
            }
            println!(
                "review width={} run={} selection_us={} audio_us={} idle_frame_ns={frames:?}",
                size.0,
                iteration,
                selection.as_micros(),
                audio.as_micros()
            );
        }
    }
}
