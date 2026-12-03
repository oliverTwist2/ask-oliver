-- CreateTable
CREATE TABLE "Chunk" (
    "id" SERIAL NOT NULL,
    "source" TEXT NOT NULL,
    "heading" TEXT NOT NULL,
    "content" TEXT NOT NULL,

    CONSTRAINT "Chunk_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Chunk_source_heading_key" ON "Chunk"("source", "heading");
