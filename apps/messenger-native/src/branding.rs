//! Rasterize the DayFlow mark at display resolution. Linear texture sampling alone
//! loses most of the detail when the 512px original is drawn at title-bar size.
use iced::widget::image::Handle;
use image::{imageops::FilterType, Rgba32FImage};
use std::{cell::RefCell, collections::HashMap, sync::LazyLock};

static SOURCE: LazyLock<Rgba32FImage> = LazyLock::new(|| {
    let mut pixels = image::load_from_memory(crate::LOGO)
        .expect("bundled DayFlow logo")
        .into_rgba32f();
    // Filter premultiplied colors so the transparent background cannot bleed
    // into the edge of the orbit. Iced expects straight alpha on upload.
    for pixel in pixels.pixels_mut() {
        let alpha = pixel[3];
        for c in &mut pixel.0[..3] {
            *c *= alpha;
        }
    }
    pixels
});

fn rasterize(side: u32) -> Handle {
    let mut pixels = image::imageops::resize(&*SOURCE, side, side, FilterType::Lanczos3);
    for pixel in pixels.pixels_mut() {
        let alpha = pixel[3];
        if alpha > 0. {
            for c in &mut pixel.0[..3] {
                *c = (*c / alpha).clamp(0., 1.);
            }
        }
    }
    let rgba = image::DynamicImage::ImageRgba32F(pixels).into_rgba8();
    Handle::from_rgba(side, side, rgba.into_raw())
}

pub fn logo(logical: u16, scale: f32) -> Handle {
    // Reusing the same handle also keeps GPU redraws from flashing an empty frame.
    thread_local! {
        static PICTURES: RefCell<HashMap<u32,Handle>> = RefCell::default();
    }
    let side = (f32::from(logical) * scale).round().clamp(1., 512.) as u32;
    PICTURES.with_borrow_mut(|cache| cache.entry(side).or_insert_with(|| rasterize(side)).clone())
}

#[test]
fn reuses_physical_pixels_across_scale_changes() {
    let initial = logo(38, 1.).id();
    for (size, scale, expected) in [
        (38, 1., 38),
        (38, 1.25, 48),
        (38, 1.5, 57),
        (38, 2., 76),
        (68, 2., 136),
    ] {
        let Handle::Rgba {
            width,
            height,
            pixels,
            ..
        } = logo(size, scale)
        else {
            panic!("expected decoded logo")
        };
        assert_eq!((width, height), (expected, expected));
        assert!(pixels.chunks_exact(4).any(|p| p[3] > 0 && p[3] < 255));
    }
    assert_ne!(initial, logo(38, 2.).id());
    assert_eq!(initial, logo(38, 1.).id());
}
