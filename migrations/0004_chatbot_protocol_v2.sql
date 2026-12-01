UPDATE chat_sessions
SET status = CASE
      WHEN status IN ('generating', 'interrupted') THEN 'active'
      ELSE status
    END,
    session_json = json_set(
      session_json,
      '$.protocolVersion', 2,
      '$.status', CASE
        WHEN json_extract(session_json, '$.status') IN ('generating', 'interrupted') THEN 'active'
        ELSE json_extract(session_json, '$.status')
      END
    )
WHERE COALESCE(json_extract(session_json, '$.protocolVersion'), 1) < 2;

UPDATE chat_turns
SET turn_json = json_set(
      CASE
        WHEN json_type(turn_json, '$.error') = 'text' THEN json_set(
          turn_json,
          '$.error', json_object(
            'code', CASE
              WHEN status = 'interrupted' THEN 'runtime_restarted'
              ELSE 'execution_failed'
            END,
            'message', json_extract(turn_json, '$.error'),
            'retryable', json('true')
          )
        )
        ELSE turn_json
      END,
      '$.protocolVersion', 2,
      '$.heartbeatAt', COALESCE(json_extract(turn_json, '$.updatedAt'), updated_at),
      '$.startedAt', COALESCE(json_extract(turn_json, '$.createdAt'), created_at)
    )
WHERE COALESCE(json_extract(turn_json, '$.protocolVersion'), 1) < 2;

UPDATE chat_events
SET type = CASE type
      WHEN 'user_message' THEN 'message.user'
      WHEN 'assistant_message' THEN 'message.assistant'
      WHEN 'question' THEN 'question.proposed'
      WHEN 'answer' THEN 'answer.user'
      WHEN 'tool_started' THEN 'tool.started'
      WHEN 'tool_completed' THEN 'tool.completed'
      WHEN 'tool_failed' THEN 'tool.failed'
      WHEN 'artifact_proposed' THEN 'artifact.proposed'
      WHEN 'artifact_selected' THEN 'artifact.selected'
      WHEN 'artifact_previewed' THEN 'artifact.previewed'
      WHEN 'artifact_confirmed' THEN 'artifact.confirmed'
      WHEN 'turn_interrupted' THEN 'turn.interrupted'
      ELSE type
    END,
    event_json = json_set(
      event_json,
      '$.protocolVersion', 2,
      '$.type', CASE json_extract(event_json, '$.type')
        WHEN 'user_message' THEN 'message.user'
        WHEN 'assistant_message' THEN 'message.assistant'
        WHEN 'question' THEN 'question.proposed'
        WHEN 'answer' THEN 'answer.user'
        WHEN 'tool_started' THEN 'tool.started'
        WHEN 'tool_completed' THEN 'tool.completed'
        WHEN 'tool_failed' THEN 'tool.failed'
        WHEN 'artifact_proposed' THEN 'artifact.proposed'
        WHEN 'artifact_selected' THEN 'artifact.selected'
        WHEN 'artifact_previewed' THEN 'artifact.previewed'
        WHEN 'artifact_confirmed' THEN 'artifact.confirmed'
        WHEN 'turn_interrupted' THEN 'turn.interrupted'
        ELSE json_extract(event_json, '$.type')
      END
    )
WHERE COALESCE(json_extract(event_json, '$.protocolVersion'), 1) < 2;

UPDATE chat_events
SET event_json = json_remove(
  json_set(
    event_json,
    '$.tool.category', CASE
      WHEN json_extract(event_json, '$.tool.name') = 'ask_user' THEN 'interaction'
      WHEN json_extract(event_json, '$.tool.name') LIKE 'propose_%' THEN 'artifact'
      ELSE 'action'
    END
  ),
  '$.tool.input'
)
WHERE type IN ('tool.started', 'tool.completed', 'tool.failed');

UPDATE chat_events
SET event_json = json_remove(
  json_set(
    event_json,
    '$.turn', json_object(
      'status', 'interrupted',
      'error', json_object(
        'code', 'runtime_restarted',
        'message', COALESCE(json_extract(event_json, '$.content'), '历史回复已中断'),
        'retryable', json('true')
      )
    )
  ),
  '$.content'
)
WHERE type = 'turn.interrupted' AND json_extract(event_json, '$.turn') IS NULL;

UPDATE chat_sessions
SET status = 'completed',
    session_json = json_set(session_json, '$.status', 'completed')
WHERE status != 'archived'
  AND EXISTS (
    SELECT 1
    FROM chat_artifacts
    WHERE chat_artifacts.session_id = chat_sessions.id
      AND chat_artifacts.status = 'confirmed'
  );

INSERT INTO internal_schema_versions(name, version, updated_at)
VALUES ('chatbot-protocol', '2', CURRENT_TIMESTAMP)
ON CONFLICT(name) DO UPDATE SET version = excluded.version, updated_at = excluded.updated_at;
