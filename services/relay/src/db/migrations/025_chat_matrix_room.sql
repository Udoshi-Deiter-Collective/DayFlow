-- Chat over Matrix: the Matrix room that carries a chat's words and reactions. The chat room stays
-- the record of who is in it. NULL until someone first writes there over Matrix.
ALTER TABLE chat_rooms ADD COLUMN IF NOT EXISTS matrix_room_id TEXT UNIQUE;

-- Set on what was copied back from Matrix, so that the relay can show it when Matrix is off, and
-- leaves it out when Matrix is on and shows the original.
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS matrix_event_id TEXT UNIQUE;
