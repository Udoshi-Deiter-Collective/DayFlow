use super::*;

impl Api {
    // Relay files predate encryption in many rooms. Both sources must remain visible.
    pub(super) async fn shared(&mut self, id: String, request: uuid::Uuid, cursor: Option<String>) {
        self.scan = None;
        let Ok(room) = self.room(&id) else {
            self.emit(Event::Shared(request, Vec::new(), None, true, true));
            return;
        };
        let mut partial = false;
        let mut stored = Vec::new();
        if cursor.is_none() {
            match self.call(&format!("chat/rooms/{id}/shared"), V::Null).await {
                Ok(v) if v["files"].is_array() && v["links"].is_array() => {
                    stored = list(&v["files"]);
                    stored.extend(list(&v["links"]));
                }
                _ => partial = true,
            }
        }
        if !room["matrixRoomId"].is_string() {
            self.emit(Event::Shared(request, stored, None, true, partial));
            return;
        }
        let Some(matrix) = self.matrix.clone() else {
            self.emit(Event::Shared(request, stored, None, true, true));
            return;
        };
        self.emit(Event::Shared(request, stored, None, false, partial));
        let events = self.events.clone();
        // Page in the background so calls, composing and room changes stay responsive.
        self.scan = Some(stream::Stream(tokio::task::spawn_local(async move {
            let mut cursor = cursor;
            for page in 1..=40 {
                let Ok((mut items, next)) = matrix.shared_page(&room, cursor).await else {
                    let _ = events.send(Event::Shared(request, Vec::new(), None, true, true));
                    return;
                };
                items.retain(|item| {
                    item["file"].is_object()
                        || item["locked"] == true
                        || crate::actions::url(s(item, "text")).is_some()
                });
                let done = next.is_none() || page == 40;
                if (!items.is_empty() || done)
                    && events
                        .send(Event::Shared(request, items, next.clone(), done, partial))
                        .is_err()
                {
                    return;
                }
                if done {
                    return;
                }
                cursor = next;
            }
        })));
    }
}
