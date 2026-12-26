// Same chunk format as workspace/chat/crypto/files.ts. Keys are carried only inside Matrix.
use super::*;
use aes_gcm::{
    aead::{Aead, Payload},
    Aes256Gcm, KeyInit, Nonce,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use std::path::PathBuf;
const CHUNK: usize = 1024 * 1024;
const MAX: usize = 200 * CHUNK;
fn chunks(bytes: &[u8], key: &[u8], size: usize, seal: bool) -> Result<Vec<u8>> {
    ensure!(size <= MAX, "Attachment too large.");
    let count = size.div_ceil(CHUNK).max(1);
    let cipher_len = size + 16 * count;
    ensure!(
        bytes.len() == if seal { size } else { cipher_len },
        "Attachment size mismatch."
    );
    let aes = Aes256Gcm::new_from_slice(key).map_err(|_| anyhow!("Invalid file key."))?;
    let mut aad = [0u8; 12];
    aad[..8].copy_from_slice(&(size as u64).to_be_bytes());
    aad[8..].copy_from_slice(&(CHUNK as u32).to_be_bytes());
    let mut output = Vec::with_capacity(if seal { cipher_len } else { size });
    let stride = if seal { CHUNK } else { CHUNK + 16 };
    for index in 0..count {
        let mut iv = [0u8; 12];
        iv[8..].copy_from_slice(&(index as u32).to_be_bytes());
        let data = Payload {
            msg: &bytes[index * stride..bytes.len().min((index + 1) * stride)],
            aad: &aad,
        };
        let nonce = Nonce::from_slice(&iv);
        output.extend(
            if seal {
                aes.encrypt(nonce, data)
            } else {
                aes.decrypt(nonce, data)
            }
            .map_err(|_| anyhow!("File authentication failed."))?,
        );
    }
    Ok(output)
}
impl Api {
    pub(super) async fn upload(&mut self, id: &str, path: &std::path::Path) -> Result<()> {
        let room = self.room(id)?;
        let meta = tokio::fs::metadata(path).await?;
        ensure!(
            meta.is_file() && meta.len() <= MAX as u64,
            "Select a file up to 200 MB."
        );
        let name = path
            .file_name()
            .and_then(|x| x.to_str())
            .unwrap_or("attachment");
        let mime = mime_guess::from_path(path)
            .first_or_octet_stream()
            .to_string();
        let bytes = tokio::fs::read(path).await?;
        let size = bytes.len();
        ensure!(size <= MAX, "File too large.");
        let mut reference = None;
        let (url, body, kind) = if let Some(m) = &self.matrix {
            ensure!(
                m.seals(&room).await?,
                "This chat is not ready for encrypted attachments."
            );
            let key = rand::random::<[u8; 32]>();
            let encrypted = chunks(&bytes, &key, size, true)?;
            reference = Some(
                json!({"key":STANDARD.encode(key),"chunk":CHUNK,"name":name,"mime":mime,"size":size}),
            );
            (
                format!("{}/v1/chat/rooms/{id}/sealed", self.base),
                encrypted,
                "application/octet-stream".to_owned(),
            )
        } else {
            ensure!(
                room["_relay"] == true
                    && room["encrypted"] != true
                    && room["matrixRoomId"].is_null(),
                "Encrypted attachment service unavailable."
            );
            let mut url = reqwest::Url::parse(&format!("{}/v1/chat/rooms/{id}/files", self.base))?;
            url.query_pairs_mut()
                .append_pair("name", name)
                .append_pair("clientId", &uuid::Uuid::new_v4().to_string());
            (url.to_string(), bytes, mime)
        };
        let length = body.len();
        let events = self.events.clone();
        let stream = futures_util::stream::unfold((body, 0usize), move |(b, i)| {
            let tx = events.clone();
            async move {
                if i >= b.len() {
                    return None;
                }
                let end = (i + 256 * 1024).min(b.len());
                let _ = tx.send(Event::Progress(end as f32 / b.len() as f32));
                Some((Ok::<_, std::io::Error>(b[i..end].to_vec()), (b, end)))
            }
        });
        let response = self
            .http
            .post(url)
            .bearer_auth(&self.token)
            .header("content-type", kind)
            .header("content-length", length)
            .timeout(Duration::from_secs(600))
            .body(reqwest::Body::wrap_stream(stream))
            .send()
            .await
            .map_err(|_| anyhow!("Upload interrupted. Try again."))?;
        let v = self.parse(response).await?;
        if let Some(mut file) = reference {
            ensure!(v["id"].is_string(), "Missing upload receipt.");
            file["id"] = v["id"].clone();
            self.matrix
                .as_ref()
                .unwrap()
                .send_file(&room, &file)
                .await?;
        }
        Ok(())
    }
    pub(super) async fn download(&mut self, id: &str, file: &V) -> Result<Vec<u8>> {
        let fid = s(file, "id");
        ensure!(
            !fid.is_empty()
                && fid.len() <= 64
                && fid
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-'),
            "Invalid file ID."
        );
        let size = file["size"]
            .as_u64()
            .filter(|&n| n <= MAX as u64)
            .ok_or(anyhow!("Invalid size."))? as usize;
        let url = if file["sealed"].is_object() {
            let v = self
                .call(&format!("chat/rooms/{id}/sealed/{fid}"), V::Null)
                .await?;
            s(&v, "url").to_owned()
        } else {
            s(file, "url").to_owned()
        };
        Self::file_bytes(&self.http, &self.base, file, &url, size).await
    }

    async fn file_bytes(
        http: &Client,
        base: &str,
        file: &V,
        url: &str,
        size: usize,
    ) -> Result<Vec<u8>> {
        let fid = s(file, "id");
        let sealed = &file["sealed"];
        ensure!(
            url.starts_with(&format!("/v1/chat/files/{fid}?")),
            "Invalid file link."
        );
        let mut response = http
            .get(format!("{base}{url}"))
            .timeout(Duration::from_secs(600))
            .send()
            .await
            .map_err(|_| anyhow!("File unavailable."))?;
        ensure!(
            response.status().is_success(),
            "File unavailable. Refresh the conversation."
        );
        let mut bytes = Vec::new();
        while let Some(part) = response
            .chunk()
            .await
            .map_err(|_| anyhow!("Download interrupted."))?
        {
            ensure!(
                bytes.len() + part.len() <= size + 16 * size.div_ceil(CHUNK).max(1),
                "File exceeds advertised size."
            );
            bytes.extend(part);
        }
        if sealed.is_object() {
            ensure!(sealed["chunk"] == CHUNK, "Unknown attachment format.");
            chunks(&bytes, &STANDARD.decode(s(sealed, "key"))?, size, false)
        } else {
            ensure!(bytes.len() == size, "File incomplete.");
            Ok(bytes)
        }
    }
    // Preview only the relay's own bounded attachments. Never fetch remote image URLs.
    pub(super) fn thumbnails(&mut self, id: String, files: Vec<V>) {
        let http = self.http.clone();
        let base = self.base.clone();
        let token = self.token.clone();
        let events = self.events.clone();
        self.thumbnails = Some(stream::Stream(tokio::spawn(async move {
            for file in files {
                let fid = s(&file, "id").to_owned();
                if fid.is_empty()
                    || fid.len() > 64
                    || !fid
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
                {
                    continue;
                }
                let Some(size) = file["size"].as_u64().filter(|n| *n <= 16 * 1024 * 1024) else {
                    continue;
                };
                let load = async {
                    let url = if file["sealed"].is_object() {
                        let info = http
                            .get(format!("{base}/v1/chat/rooms/{id}/sealed/{fid}"))
                            .bearer_auth(&token)
                            .send()
                            .await
                            .ok()?
                            .error_for_status()
                            .ok()?
                            .json::<V>()
                            .await
                            .ok()?;
                        s(&info, "url").to_owned()
                    } else {
                        s(&file, "url").to_owned()
                    };
                    let bytes = Self::file_bytes(&http, &base, &file, &url, size as usize)
                        .await
                        .ok()?;
                    tokio::task::spawn_blocking(move || crate::media::picture(&bytes).ok())
                        .await
                        .ok()?
                };
                if let Ok(Some(pic)) = tokio::time::timeout(Duration::from_secs(20), load).await {
                    if events.send(Event::Thumbnail(id.clone(), fid, pic)).is_err() {
                        return;
                    }
                }
            }
        })));
    }
    pub(super) async fn save(&mut self, id: &str, file: &V, path: PathBuf) -> Result<()> {
        let bytes = self.download(id, file).await?;
        let mut tmp = tempfile::NamedTempFile::new_in(
            path.parent().ok_or(anyhow!("Choose a destination."))?,
        )?;
        std::io::Write::write_all(&mut tmp, &bytes)?;
        tmp.persist(path)?;
        Ok(())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn boundaries_and_tamper() {
        for n in [0, 1, CHUNK - 1, CHUNK, CHUNK + 1] {
            let data = vec![45; n];
            let key = rand::random::<[u8; 32]>();
            let mut c = chunks(&data, &key, n, true).unwrap();
            assert_eq!(chunks(&c, &key, n, false).unwrap(), data);
            c[0] ^= 1;
            assert!(chunks(&c, &key, n, false).is_err());
        }
    }
}
