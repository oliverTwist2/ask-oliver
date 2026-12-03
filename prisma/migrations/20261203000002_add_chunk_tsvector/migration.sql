-- Add generated tsvector column and GIN index for PostgreSQL full-text search
ALTER TABLE "Chunk"
ADD COLUMN "tsvector" tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('english', coalesce("heading", '')), 'A') ||
    setweight(to_tsvector('english', coalesce("content", '')), 'B')
) STORED;

-- CreateIndex
CREATE INDEX "Chunk_tsvector_idx" ON "Chunk" USING GIN ("tsvector");
