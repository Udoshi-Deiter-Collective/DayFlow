use anyhow::{anyhow, ensure, Result};
use cpal::{
    traits::{DeviceTrait, HostTrait, StreamTrait},
    FromSample, SizedSample,
};
use std::sync::{Arc, Mutex};
pub struct Capture {
    _stream: cpal::Stream,
    buffer: Arc<Mutex<Vec<i16>>>,
    rate: u32,
}
impl Capture {
    pub fn start() -> Result<Self> {
        let device = cpal::default_host()
            .default_input_device()
            .ok_or(anyhow!("No microphone found."))?;
        let config = device.default_input_config()?;
        let rate = config.sample_rate().0;
        let buffer = Arc::new(Mutex::new(Vec::new()));
        fn input<T: SizedSample + Copy>(
            d: &cpal::Device,
            c: &cpal::SupportedStreamConfig,
            b: Arc<Mutex<Vec<i16>>>,
        ) -> Result<cpal::Stream>
        where
            i16: FromSample<T>,
        {
            let step = c.channels() as usize;
            let limit = c.sample_rate().0 as usize * 600;
            Ok(d.build_input_stream(
                &c.config(),
                move |samples: &[T], _| {
                    if let Ok(mut buf) = b.lock() {
                        let space = limit.saturating_sub(buf.len());
                        buf.extend(
                            samples
                                .iter()
                                .step_by(step)
                                .take(space)
                                .map(|v| i16::from_sample_(*v)),
                        );
                    }
                },
                |_| {},
                None,
            )?)
        }
        let stream = match config.sample_format() {
            cpal::SampleFormat::I16 => input::<i16>(&device, &config, buffer.clone())?,
            cpal::SampleFormat::U16 => input::<u16>(&device, &config, buffer.clone())?,
            cpal::SampleFormat::F32 => input::<f32>(&device, &config, buffer.clone())?,
            _ => anyhow::bail!("Unsupported microphone format."),
        };
        stream.play()?;
        Ok(Self {
            _stream: stream,
            buffer,
            rate,
        })
    }
    pub fn seconds(&self) -> usize {
        self.buffer.lock().unwrap().len() / self.rate as usize
    }
    pub fn finish(self) -> Result<tempfile::TempPath> {
        drop(self._stream);
        let data = self.buffer.lock().unwrap();
        ensure!(!data.is_empty(), "The microphone did not capture audio.");
        let path = tempfile::Builder::new()
            .prefix("voice-note-")
            .suffix(".wav")
            .tempfile()?
            .into_temp_path();
        let mut writer = hound::WavWriter::create(
            &path,
            hound::WavSpec {
                channels: 1,
                sample_rate: self.rate,
                bits_per_sample: 16,
                sample_format: hound::SampleFormat::Int,
            },
        )?;
        for sample in data.iter() {
            writer.write_sample(*sample)?
        }
        writer.finalize()?;
        Ok(path)
    }
}
pub struct Playback {
    _stream: rodio::OutputStream,
    pub sink: rodio::Sink,
}
impl Playback {
    pub fn play(bytes: Vec<u8>) -> Result<Self> {
        let (stream, h) = rodio::OutputStream::try_default()?;
        let sink = h.play_once(std::io::Cursor::new(bytes))?;
        Ok(Self {
            _stream: stream,
            sink,
        })
    }
}
pub fn picture(data: &[u8]) -> Result<iced::widget::image::Handle> {
    let mut reader = image::ImageReader::new(std::io::Cursor::new(data)).with_guessed_format()?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(8192);
    limits.max_image_height = Some(8192);
    limits.max_alloc = Some(192 * 1024 * 1024);
    reader.limits(limits);
    let pic = reader.decode()?.thumbnail(1000, 700).to_rgba8();
    Ok(iced::widget::image::Handle::from_rgba(
        pic.width(),
        pic.height(),
        pic.into_raw(),
    ))
}
