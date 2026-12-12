//! A bounded, explicitly local media selection. Never accepts a URL or uploads.
use std::path::{Path, PathBuf};

pub const MAX_BYTES: u64 = 256 * 1024 * 1024;
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Video,
    Audio,
}
#[derive(Debug)]
pub struct LocalMedia {
    pub path: PathBuf,
    pub name: String,
    pub kind: Kind,
    pub preview_start: f64,
}

pub fn inspect(path: &Path) -> Result<LocalMedia, &'static str> {
    if !cfg!(any(target_os = "macos", target_os = "windows")) {
        return Err("Local audio and video review is not supported on this platform yet.");
    }
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let kind = match ext.as_str() {
        "mp4" | "mov" | "m4v" => Kind::Video,
        "mp3" | "m4a" | "wav" => Kind::Audio,
        _ => return Err("Choose one MP4, MOV, M4V, MP3, M4A or WAV file."),
    };
    let metadata = std::fs::metadata(path).map_err(|_| "The selected file is unavailable.")?;
    if !metadata.is_file() || metadata.len() == 0 || metadata.len() > MAX_BYTES {
        return Err("Choose a non-empty file no larger than 256 MiB.");
    }
    let name = path
        .file_name()
        .ok_or("The selected file has no name.")?
        .to_string_lossy()
        .into_owned();
    #[cfg(target_os = "macos")]
    let preview_start = if kind == Kind::Video {
        video_preview_start(path)
    } else {
        0.0
    };
    #[cfg(not(target_os = "macos"))]
    let preview_start = 0.0;
    Ok(LocalMedia {
        path: path.to_owned(),
        name,
        kind,
        preview_start,
    })
}

#[cfg(target_os = "macos")]
fn video_preview_start(path: &Path) -> f64 {
    use objc2::rc::autoreleasepool;
    use objc2_av_foundation::{AVAssetImageGenerator, AVMediaTypeVideo, AVURLAsset};
    use objc2_core_media::CMTime;
    use objc2_foundation::{NSString, NSURL};

    autoreleasepool(|_| {
        let Some(path) = path.to_str() else {
            return 0.0;
        };
        let url = NSURL::fileURLWithPath(&NSString::from_str(path));
        let asset = unsafe { AVURLAsset::URLAssetWithURL_options(&url, None) };
        let Some(video) = (unsafe { AVMediaTypeVideo }) else {
            return 0.0;
        };
        // AVFoundation's synchronous track and frame readers run on the file inspection worker.
        #[allow(deprecated)]
        let tracks = unsafe { asset.tracksWithMediaType(video) };
        let Some(track) = tracks.firstObject() else {
            return 0.0;
        };
        #[allow(deprecated)]
        let min_frame = unsafe { track.minFrameDuration().seconds() };
        #[allow(deprecated)]
        let nominal_fps = unsafe { track.nominalFrameRate() } as f64;
        let frame = if min_frame.is_finite() && min_frame > 0.0 {
            min_frame
        } else if nominal_fps.is_finite() && nominal_fps > 0.0 {
            1.0 / nominal_fps
        } else {
            1.0 / 30.0
        };
        let generator = unsafe { AVAssetImageGenerator::assetImageGeneratorWithAsset(&asset) };
        let at = |seconds| unsafe { CMTime::with_seconds(seconds, 600_000) };
        let mut actual = at(0.0);
        unsafe {
            generator.setRequestedTimeToleranceBefore(at(0.0));
            generator.setRequestedTimeToleranceAfter(at(0.0));
        }
        #[allow(deprecated)]
        let first =
            unsafe { generator.copyCGImageAtTime_actualTime_error(at(frame / 2.0), &mut actual) };
        if first.is_ok() {
            return 0.0;
        }
        unsafe { generator.setRequestedTimeToleranceAfter(at(frame)) };
        #[allow(deprecated)]
        let next =
            unsafe { generator.copyCGImageAtTime_actualTime_error(at(frame / 2.0), &mut actual) };
        if next.is_ok() && unsafe { actual.seconds() } > frame / 2.0 {
            frame
        } else {
            0.0
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(target_os = "macos")]
    #[test]
    fn video_preview_uses_the_first_available_frame_without_shifting_zero_start() {
        let fixtures = Path::new(env!("CARGO_MANIFEST_DIR")).join("test-fixtures");
        let normal = inspect(&fixtures.join("zero-frame-control.mp4")).unwrap();
        let delayed = inspect(&fixtures.join("opening-gap-fixture.mp4")).unwrap();
        assert_eq!(normal.preview_start, 0.0);
        assert!((delayed.preview_start - 1.0 / 30.0).abs() < 0.001);
    }

    #[test]
    fn rejects_unsupported_or_missing_files_without_network() {
        if cfg!(any(target_os = "macos", target_os = "windows")) {
            assert!(inspect(Path::new("fictional.txt")).is_err());
            assert!(inspect(Path::new("missing.mp4")).is_err());
        } else {
            assert!(
                inspect(Path::new("missing.mp4"))
                    .unwrap_err()
                    .contains("not supported")
            );
        }
    }
}
