-- Every message and reaction in Synapse that has not been taken back, one JSON object a line, for
-- services/relay/src/chat/copy-back.ts. Read with psql -At on Synapse's database.
SELECT json_build_object(
  'eventId', e.event_id,
  'type', e.type,
  'roomId', e.room_id,
  'sender', e.sender,
  'ts', e.origin_server_ts,
  -- As text: Postgres cannot open JSON that holds \u0000, which anyone may send.
  'json', j.json)
FROM events e
JOIN event_json j ON j.event_id = e.event_id
WHERE e.type IN ('m.room.message', 'm.reaction')
  AND NOT e.outlier
  AND e.rejection_reason IS NULL
  AND NOT EXISTS (SELECT 1 FROM redactions r WHERE r.redacts = e.event_id)
ORDER BY e.stream_ordering;
