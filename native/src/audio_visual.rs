use hound::{SampleFormat, WavReader};
use rune::Waker;
use std::fs::File;
use std::io::{BufReader, Read};
use std::path::PathBuf;
use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
    mpsc::{self, Receiver, TryRecvError},
};
use std::thread;

const MAX_WINDOWS: u32 = 120_000;
const OVERVIEW_BARS: usize = 48;
const UNREADABLE: &str = "Waveform is unavailable for this WAV.";

#[derive(Clone, Copy, Default, PartialEq, Eq)]
pub enum Treatment {
    #[default]
    Level,
    Waveform,
    Still,
}

#[derive(Clone, Copy)]
pub struct Sample {
    pub rms: f32,
    pub peak: f32,
}

pub struct Envelope {
    rate: u32,
    frames_per_window: u32,
    samples: Vec<Sample>,
    pub overview: [f32; OVERVIEW_BARS],
}

impl Envelope {
    pub fn index_at(&self, seconds: f64) -> usize {
        let frame = seconds.max(0.0) * f64::from(self.rate);
        ((frame / f64::from(self.frames_per_window)) as usize).min(self.samples.len() - 1)
    }

    pub fn sample(&self, index: usize) -> Sample {
        self.samples[index]
    }

    pub fn overview_index(&self, index: usize) -> usize {
        index * OVERVIEW_BARS / self.samples.len()
    }
}

#[cfg(test)]
impl Envelope {
    pub(super) fn fixture() -> Self {
        Self {
            rate: 48000,
            frames_per_window: 4800,
            samples: vec![
                Sample {
                    rms: 0.25,
                    peak: 0.5
                };
                OVERVIEW_BARS
            ],
            overview: [0.5; OVERVIEW_BARS],
        }
    }
}

fn read_envelope(reader: impl Read, cancelled: &AtomicBool) -> Result<Envelope, &'static str> {
    let mut wav = WavReader::new(reader).map_err(|_| UNREADABLE)?;
    let spec = wav.spec();
    let channels = u32::from(spec.channels);
    if channels == 0 || spec.sample_rate == 0 || wav.len() == 0 {
        return Err(UNREADABLE);
    }
    let frames = wav.len() / channels;
    // Very long recordings use wider, evenly spaced windows to bound memory.
    let frames_per_window = (spec.sample_rate / 25)
        .max(frames.div_ceil(MAX_WINDOWS))
        .max(1);
    let values_per_window = u64::from(frames_per_window) * u64::from(channels);

    let samples = match spec.sample_format {
        SampleFormat::Float => collect_samples(wav.samples::<f32>(), values_per_window, cancelled)?,
        SampleFormat::Int => {
            let scale = 2_f32.powi(i32::from(spec.bits_per_sample) - 1);
            collect_samples(
                wav.samples::<i32>()
                    .map(|sample| sample.map(|value| value as f32 / scale)),
                values_per_window,
                cancelled,
            )?
        }
    };
    if samples.is_empty() {
        return Err(UNREADABLE);
    }
    let overview = std::array::from_fn(|index| {
        let start = index * samples.len() / OVERVIEW_BARS;
        let end = ((index + 1) * samples.len()).div_ceil(OVERVIEW_BARS);
        samples[start..end]
            .iter()
            .map(|sample| sample.peak)
            .fold(0.0, f32::max)
    });

    Ok(Envelope {
        rate: spec.sample_rate,
        frames_per_window,
        samples,
        overview,
    })
}

fn collect_samples(
    values: impl Iterator<Item = Result<f32, hound::Error>>,
    window: u64,
    cancelled: &AtomicBool,
) -> Result<Vec<Sample>, &'static str> {
    let mut samples = Vec::new();
    let mut sum = 0.0;
    let mut peak: f32 = 0.0;
    let mut count = 0;
    for value in values {
        if count == 0 && cancelled.load(Ordering::Acquire) {
            return Err("Audio analysis cancelled.");
        }
        let value = value.map_err(|_| UNREADABLE)?;
        if !value.is_finite() {
            return Err(UNREADABLE);
        }
        let value = value.abs().min(1.0);
        sum += f64::from(value) * f64::from(value);
        peak = peak.max(value);
        count += 1;
        if count == window {
            samples.push(Sample {
                rms: (sum / count as f64).sqrt() as f32,
                peak,
            });
            sum = 0.0;
            peak = 0.0;
            count = 0;
        }
    }
    if count > 0 {
        samples.push(Sample {
            rms: (sum / count as f64).sqrt() as f32,
            peak,
        });
    }
    Ok(samples)
}

pub struct Analysis {
    result: Receiver<Result<Envelope, &'static str>>,
    cancelled: Arc<AtomicBool>,
}

impl Analysis {
    pub fn start(path: PathBuf, waker: Waker) -> Self {
        let (send, result) = mpsc::channel();
        let cancelled = Arc::new(AtomicBool::new(false));
        let worker_cancelled = cancelled.clone();
        thread::spawn(move || {
            let result = File::open(path).map_err(|_| UNREADABLE).and_then(|source| {
                let reader = BufReader::new(source).take(crate::local_media::MAX_BYTES);
                read_envelope(reader, &worker_cancelled)
            });
            let _ = send.send(result);
            waker();
        });
        Self { result, cancelled }
    }

    pub fn poll(&self) -> Option<Result<Envelope, &'static str>> {
        match self.result.try_recv() {
            Ok(result) => Some(result),
            Err(TryRecvError::Empty) => None,
            Err(TryRecvError::Disconnected) => Some(Err(UNREADABLE)),
        }
    }
}

impl Drop for Analysis {
    fn drop(&mut self) {
        self.cancelled.store(true, Ordering::Release);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn computes_signal_and_silence_at_the_source_playhead() {
        let mut bytes = Cursor::new(Vec::new());
        let spec = hound::WavSpec {
            channels: 2,
            sample_rate: 1000,
            bits_per_sample: 16,
            sample_format: SampleFormat::Int,
        };
        {
            let mut wav = hound::WavWriter::new(&mut bytes, spec).unwrap();
            for _ in 0..80 {
                wav.write_sample(0i16).unwrap();
            }
            for _ in 0..40 {
                wav.write_sample(16384i16).unwrap();
                wav.write_sample(-16384i16).unwrap();
            }
            wav.finalize().unwrap();
        }
        bytes.set_position(0);
        let envelope = read_envelope(bytes, &AtomicBool::new(false)).unwrap();
        let before = envelope.sample(envelope.index_at(0.039));
        let after = envelope.sample(envelope.index_at(0.040));
        assert_eq!((before.rms, before.peak), (0.0, 0.0));
        assert_eq!((after.rms, after.peak), (0.5, 0.5));
        assert_eq!(envelope.overview[0], 0.0);
        assert_eq!(envelope.overview[47], 0.5);
        assert_eq!(envelope.index_at(10.0), 1);
    }

    #[test]
    fn unreadable_wave_does_not_become_a_silent_visual() {
        assert!(read_envelope(&b"broken"[..], &AtomicBool::new(false)).is_err());
        let cancelled = AtomicBool::new(true);
        assert!(collect_samples([Ok(0.5)].into_iter(), 1, &cancelled).is_err());
    }
}
