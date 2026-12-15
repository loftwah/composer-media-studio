use rune::Waker;
use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
    mpsc::{self, Receiver, TryRecvError},
};
use std::thread;
use std::time::Duration;

#[derive(Clone, Copy)]
pub struct Range {
    pub start: f64,
    pub end: f64,
}

impl Range {
    pub fn new(start: f64, end: f64, duration: f64) -> Option<Self> {
        if start.is_finite()
            && end.is_finite()
            && duration.is_finite()
            && start >= 0.0
            && end > start
            && end <= duration
        {
            Some(Self { start, end })
        } else {
            None
        }
    }
}

pub struct ExportJob {
    result: Receiver<Result<String, &'static str>>,
    cancelled: Arc<AtomicBool>,
}

#[cfg(test)]
impl ExportJob {
    pub(super) fn fixture(
        result: Receiver<Result<String, &'static str>>,
        cancelled: Arc<AtomicBool>,
    ) -> Self {
        Self { result, cancelled }
    }
}

impl ExportJob {
    pub fn start(source: PathBuf, destination: PathBuf, range: Range, waker: Waker) -> Self {
        let (send, result) = mpsc::channel();
        let cancelled = Arc::new(AtomicBool::new(false));
        let worker_cancelled = cancelled.clone();
        thread::spawn(move || {
            let saved = export(&source, &destination, range, &worker_cancelled);
            let _ = send.send(saved.map(|()| {
                destination
                    .file_name()
                    .unwrap_or(destination.as_os_str())
                    .to_string_lossy()
                    .into_owned()
            }));
            waker();
        });
        Self { result, cancelled }
    }

    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::Release);
    }

    pub fn poll(&self) -> Option<Result<String, &'static str>> {
        match self.result.try_recv() {
            Ok(result) => Some(result),
            Err(TryRecvError::Empty) => None,
            Err(TryRecvError::Disconnected) => Some(Err("Clip export stopped. Try again.")),
        }
    }
}

impl Drop for ExportJob {
    fn drop(&mut self) {
        self.cancel();
    }
}

fn export(
    source: &Path,
    destination: &Path,
    range: Range,
    cancelled: &AtomicBool,
) -> Result<(), &'static str> {
    if !destination
        .extension()
        .and_then(OsStr::to_str)
        .is_some_and(|extension| extension.eq_ignore_ascii_case("mov"))
    {
        return Err("Choose a filename ending in .mov.");
    }
    if destination.symlink_metadata().is_ok() {
        return Err("That file already exists. Choose a new name.");
    }
    if cancelled.load(Ordering::Acquire) {
        return Err("Clip export cancelled.");
    }

    let parent = destination
        .parent()
        .ok_or("Choose a folder for the clip.")?;
    let temporary = tempfile::Builder::new()
        .prefix(".rune-clip-")
        .tempdir_in(parent)
        .map_err(|_| "Could not create the clip there. Choose another folder.")?;
    let staged = temporary.path().join("clip.mov");
    let mut child = Command::new("/usr/bin/avconvert")
        .arg("--source")
        .arg(source)
        .args(["--preset", "PresetHighestQuality", "--output"])
        .arg(&staged)
        .args(["--start", &range.start.to_string()])
        .args(["--duration", &(range.end - range.start).to_string()])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "Could not start the macOS video exporter.")?;

    loop {
        if cancelled.load(Ordering::Acquire) {
            let _ = child.kill();
            let _ = child.wait();
            return Err("Clip export cancelled.");
        }
        match child.try_wait() {
            Ok(Some(status)) if status.success() => break,
            Ok(Some(_)) => return Err("Could not export this video. Try another source or range."),
            Ok(None) => thread::sleep(Duration::from_millis(35)),
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("Clip export stopped. Try again.");
            }
        }
    }

    if cancelled.load(Ordering::Acquire) {
        return Err("Clip export cancelled.");
    }
    if !staged.metadata().is_ok_and(|metadata| metadata.len() > 0) {
        return Err("The video exporter produced an empty clip.");
    }

    // Install the completed output in one operation. A destination that appeared
    // while encoding must still be protected from replacement.
    std::fs::hard_link(&staged, destination).map_err(|error| {
        if error.kind() == std::io::ErrorKind::AlreadyExists {
            "That file already exists. Choose a new name."
        } else {
            "Could not save the clip there. Choose another folder."
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn range_requires_finite_ordered_marks_inside_the_source() {
        assert!(Range::new(0.8, 3.1, 4.0).is_some());
        assert!(Range::new(0.0, 4.0, 4.0).is_some());
        assert!(Range::new(2.0, 2.0, 4.0).is_none());
        assert!(Range::new(0.0, 4.1, 4.0).is_none());
        assert!(Range::new(-0.1, 3.0, 4.0).is_none());
        assert!(Range::new(0.0, f64::NAN, 4.0).is_none());
    }

    #[test]
    fn an_existing_file_or_cancelled_job_cannot_be_replaced() {
        let directory = tempfile::tempdir().unwrap();
        let source = directory.path().join("source.mp4");
        let existing = directory.path().join("existing.mov");
        std::fs::write(&existing, b"previous output").unwrap();
        let range = Range::new(0.0, 1.0, 1.0).unwrap();
        let cancelled = AtomicBool::new(false);
        assert_eq!(
            export(&source, &existing, range, &cancelled),
            Err("That file already exists. Choose a new name.")
        );
        assert_eq!(std::fs::read(&existing).unwrap(), b"previous output");
        let new = directory.path().join("new.mov");
        cancelled.store(true, Ordering::Release);
        assert_eq!(
            export(&source, &new, range, &cancelled),
            Err("Clip export cancelled.")
        );
        assert!(!new.exists());
    }
}
