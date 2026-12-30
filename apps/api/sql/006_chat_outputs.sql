-- Keep the original message immutable. A missing row denotes revision zero.
CREATE TABLE chat_outputs (
 message integer NOT NULL REFERENCES chat_messages ON DELETE CASCADE,
 key text NOT NULL,
 revision integer NOT NULL CHECK (revision > 0),
 title text NOT NULL,
 content text,
 acceptance text,
 resource integer REFERENCES resources,
 task integer REFERENCES tasks,
 PRIMARY KEY (message,key),
 CHECK (
   (key='document' AND task IS NULL AND acceptance IS NULL AND (content IS NOT NULL OR resource IS NOT NULL))
   OR
   (key<>'document' AND resource IS NULL AND content IS NULL AND acceptance IS NOT NULL)
 )
);

-- A response can reproduce a selected private draft verbatim. Do not send it
-- again as implicit history after that reference has been removed.
ALTER TABLE chat_messages ADD COLUMN based_on_draft boolean NOT NULL DEFAULT false;

-- Structured previews kept the operation UUID on the original message. Never
-- infer an association from a title. Plain text saves need the old browser key.
INSERT INTO chat_outputs(message,key,revision,title,resource)
 SELECT m.id,'document',1,r.name,r.id
 FROM chat_messages m
 JOIN conversations c ON c.id=m.thread
 JOIN operation_keys o ON o.project=c.project AND o.uid=c.uid AND o.operation='resource'
   AND o.key::text=m.data#>>'{document,key}'
 JOIN resources r ON r.project=c.project AND r.kind='doc' AND r.id::text=o.result->>'id'
 WHERE m.role='assistant';

INSERT INTO chat_outputs(message,key,revision,title,acceptance,task)
 SELECT m.id,o.key::text,1,t.title,t.acceptance,t.id
 FROM chat_messages m
 JOIN conversations c ON c.id=m.thread
 CROSS JOIN LATERAL jsonb_array_elements(
   CASE WHEN jsonb_typeof(m.data->'items')='array' THEN m.data->'items' ELSE '[]'::jsonb END
 ) item
 JOIN operation_keys o ON o.project=c.project AND o.uid=c.uid AND o.operation='create'
   AND o.key::text=item->>'key'
 JOIN tasks t ON t.project=c.project AND t.id::text=o.result->>'id'
 WHERE m.role='assistant'
 ON CONFLICT DO NOTHING;
