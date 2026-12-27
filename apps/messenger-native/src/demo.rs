use crate::*;
use serde_json::json;
pub fn load(app: &mut App) {
    app.screen = Screen::Inbox;
    app.directory = json!({"me":"you","people":[
 {"id":"a","name":"Maya Chen","online":true},{"id":"b","name":"Theo Brooks","online":true},
 {"id":"c","name":"Nina Shah","online":false},{"id":"d","name":"Jon Bell","online":false}]});
    for (id, title, members, unread, lines) in [
        (
            "1",
            "",
            vec!["a"],
            0,
            vec![
                ("a", "Want to catch the sunset from the north trail?"),
                ("you", "Yes! How long is the walk up?"),
                (
                    "a",
                    "About twenty minutes from the lake. We can meet at the boathouse.",
                ),
                ("you", "Perfect. I’ll bring my camera."),
                ("a", "See you at six!"),
            ],
        ),
        (
            "2",
            "Weekend plans",
            vec!["b", "a", "c"],
            2,
            vec![
                ("b", "I found a spot by the lake."),
                ("c", "I’ll bring the picnic blanket."),
            ],
        ),
        (
            "3",
            "",
            vec!["b"],
            0,
            vec![("you", "Thanks for the playlist!")],
        ),
        (
            "4",
            "",
            vec!["c"],
            0,
            vec![("c", "Coffee tomorrow morning?")],
        ),
    ] {
        let mut items = vec![];
        for (i, (sender, msg)) in lines.iter().enumerate() {
            items.push(json!({"id":i,"senderId":sender,"text":msg,"at":(chrono::Utc::now()-chrono::Duration::minutes(id.parse::<i64>().unwrap()*12-i as i64)).to_rfc3339()}))
        }
        app.rooms.push(
            json!({"id":id,"title":title,"members":members,"last":items.last(),"unread":unread}),
        );
        app.history.insert(id.into(), items);
    }
    app.active = "1".into();
}
