CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;
CREATE TABLE public.brain_conversations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), title text NOT NULL, filename text NOT NULL, storage_path text NOT NULL UNIQUE, sha256 text NOT NULL UNIQUE, uploaded_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), meeting_date text, participants text[] NOT NULL DEFAULT '{}', summary text NOT NULL DEFAULT '', status text NOT NULL DEFAULT 'uploaded' CHECK(status IN ('uploaded','processing','ready','needs_review')), analysis jsonb, error_note text, model text, indexed_at timestamptz);
CREATE INDEX brain_conversations_created_idx ON public.brain_conversations(created_at DESC);
CREATE INDEX brain_conversations_uploader_idx ON public.brain_conversations(uploaded_by);
CREATE TABLE public.brain_items (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), conversation_id uuid NOT NULL REFERENCES public.brain_conversations(id), kind text NOT NULL CHECK(kind IN ('task','idea','improvement','decision','question','risk')), title text NOT NULL, detail text NOT NULL, owner text NOT NULL DEFAULT 'Unassigned', priority text NOT NULL DEFAULT 'normal' CHECK(priority IN ('high','normal','low')), evidence text NOT NULL, source_ref text NOT NULL DEFAULT '', status text NOT NULL DEFAULT 'suggested' CHECK(status IN ('suggested','accepted','done','dismissed')), reviewed_by uuid, reviewed_at timestamptz, search_text tsvector GENERATED ALWAYS AS (to_tsvector('english',title || ' ' || detail || ' ' || owner || ' ' || evidence)) STORED);
CREATE INDEX brain_items_conversation_idx ON public.brain_items(conversation_id);
CREATE INDEX brain_items_search_idx ON public.brain_items USING gin(search_text);
CREATE INDEX brain_items_reviewer_idx ON public.brain_items(reviewed_by);
CREATE TABLE public.brain_chunks (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), conversation_id uuid NOT NULL REFERENCES public.brain_conversations(id), chunk_no integer NOT NULL, body text NOT NULL, embedding extensions.vector(3072), embedding_model text NOT NULL DEFAULT 'google/gemini-embedding-2', search_text tsvector GENERATED ALWAYS AS (to_tsvector('english',body)) STORED, UNIQUE(conversation_id,chunk_no));
CREATE INDEX brain_chunks_search_idx ON public.brain_chunks USING gin(search_text);
CREATE TABLE public.brain_reviews (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), item_id uuid NOT NULL REFERENCES public.brain_items(id), actor_id uuid NOT NULL, status text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX brain_reviews_item_idx ON public.brain_reviews(item_id,created_at DESC);
CREATE INDEX brain_reviews_actor_idx ON public.brain_reviews(actor_id);
GRANT ALL ON public.brain_conversations,public.brain_items,public.brain_chunks,public.brain_reviews TO service_role;
REVOKE ALL ON public.brain_conversations,public.brain_items,public.brain_chunks,public.brain_reviews FROM anon,authenticated;
ALTER TABLE public.brain_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.brain_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.brain_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.brain_reviews ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION public.brain_search(_query text,_embedding extensions.vector DEFAULT NULL,_offset integer DEFAULT 0) RETURNS TABLE(id uuid,title text,summary text,filename text,status text,created_at timestamptz,excerpt text,score double precision) LANGUAGE sql STABLE SET search_path=public,extensions AS $$
WITH hits AS (SELECT c.conversation_id,c.body, CASE WHEN _embedding IS NOT NULL AND c.embedding IS NOT NULL THEN 1-(c.embedding <=> _embedding) ELSE 0 END AS similarity, ts_rank(c.search_text,websearch_to_tsquery('english',left(_query,300))) AS text_rank FROM brain_chunks c WHERE (_embedding IS NOT NULL AND c.embedding IS NOT NULL) OR c.search_text @@ websearch_to_tsquery('english',left(_query,300))), best AS (SELECT DISTINCT ON(conversation_id) conversation_id,body,(similarity+text_rank)::double precision AS score FROM hits ORDER BY conversation_id,(similarity+text_rank) DESC)
SELECT b.id,b.title,b.summary,b.filename,b.status,b.created_at,left(best.body,500),best.score FROM best JOIN brain_conversations b ON b.id=best.conversation_id ORDER BY best.score DESC,b.created_at DESC LIMIT 20 OFFSET greatest(0,least(_offset,10000)); $$;
REVOKE ALL ON FUNCTION public.brain_search(text,extensions.vector,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.brain_search(text,extensions.vector,integer) TO service_role;
CREATE FUNCTION public.brain_review_item(_id uuid,_actor uuid,_status text) RETURNS void LANGUAGE plpgsql SET search_path=public AS $$ BEGIN IF _status NOT IN ('suggested','accepted','done','dismissed') THEN RAISE EXCEPTION 'Invalid review'; END IF; UPDATE brain_items SET status=_status,reviewed_by=_actor,reviewed_at=now() WHERE id=_id; IF NOT FOUND THEN RAISE EXCEPTION 'Item unavailable'; END IF; INSERT INTO brain_reviews(item_id,actor_id,status) VALUES(_id,_actor,_status); END $$;
REVOKE ALL ON FUNCTION public.brain_review_item(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.brain_review_item(uuid,uuid,text) TO service_role;
-- No browser storage policies: files are served only after the server's unlocked-admin check.
