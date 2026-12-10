-- Plain-words descriptions of a group of stored files about one well or property.
CREATE TABLE "TopicSummary" (
    "subject" VARCHAR(80) NOT NULL,
    "group" VARCHAR(30) NOT NULL,
    "version" VARCHAR(64) NOT NULL,
    "summary" TEXT NOT NULL,
    "points" TEXT[],
    "filesRead" INTEGER NOT NULL,
    "model" VARCHAR(40) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TopicSummary_pkey" PRIMARY KEY ("subject","group")
);
