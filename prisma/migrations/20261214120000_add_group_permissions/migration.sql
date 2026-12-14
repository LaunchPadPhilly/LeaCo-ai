-- Groups and site permissions (docs/decisions/0002-group-based-access-control.md, M1).
-- Purely additive: Role, UserRole and RoleName are left in place as a recovery source and are
-- dropped in a later, separate migration. Groups hold site permissions only; data access
-- (McpScope) stays a per-person grant, so there is no GroupScopeGrant.
-- (The generated DROP INDEX "DocumentPage_searchVector_idx" and ALTER COLUMN ... DROP DEFAULT
-- were removed: prisma misreads that generated column.)

-- CreateEnum
CREATE TYPE "SitePermission" AS ENUM ('USERS_MANAGE', 'GROUPS_MANAGE', 'AGENTS_MANAGE', 'CLIENTS_MANAGE', 'ACTIVITY_READ', 'CONTRACTORS_READ', 'CONTRACTORS_MANAGE', 'CONTRACTORS_TEXT', 'ISSUES_MANAGE', 'MAP_MANAGE', 'PROSPECTS_READ');

-- CreateTable
CREATE TABLE "Group" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdBy" TEXT,

    CONSTRAINT "Group_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GroupMembership" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "addedBy" TEXT,
    "removedAt" TIMESTAMP(3),
    "removedBy" TEXT,

    CONSTRAINT "GroupMembership_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GroupPermissionGrant" (
    "id" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "permission" "SitePermission" NOT NULL,
    "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "grantedBy" TEXT,
    "revokedAt" TIMESTAMP(3),
    "revokedBy" TEXT,

    CONSTRAINT "GroupPermissionGrant_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Group_slug_key" ON "Group"("slug");

-- CreateIndex
CREATE INDEX "GroupMembership_userId_removedAt_idx" ON "GroupMembership"("userId", "removedAt");

-- CreateIndex
CREATE INDEX "GroupMembership_groupId_removedAt_idx" ON "GroupMembership"("groupId", "removedAt");

-- CreateIndex
CREATE UNIQUE INDEX "GroupMembership_userId_groupId_key" ON "GroupMembership"("userId", "groupId");

-- CreateIndex
CREATE INDEX "GroupPermissionGrant_groupId_revokedAt_idx" ON "GroupPermissionGrant"("groupId", "revokedAt");

-- CreateIndex
CREATE UNIQUE INDEX "GroupPermissionGrant_groupId_permission_key" ON "GroupPermissionGrant"("groupId", "permission");

-- AddForeignKey
ALTER TABLE "GroupMembership" ADD CONSTRAINT "GroupMembership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GroupMembership" ADD CONSTRAINT "GroupMembership_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "Group"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GroupPermissionGrant" ADD CONSTRAINT "GroupPermissionGrant_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "Group"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The protected Admin group, holding every site permission.
INSERT INTO "Group" ("id", "slug", "name", "description", "isSystem", "updatedAt", "createdBy")
VALUES ('grp_admin', 'admin', 'Admin', 'Everything in Admin. Can''t be deleted or left with no members.', true, CURRENT_TIMESTAMP, 'system:migration')
ON CONFLICT ("id") DO NOTHING;

INSERT INTO "GroupPermissionGrant" ("id", "groupId", "permission", "grantedBy")
SELECT 'gpg_admin_' || lower(p::text), 'grp_admin', p, 'system:migration'
FROM unnest(enum_range(NULL::"SitePermission")) AS p
ON CONFLICT ("groupId", "permission") DO NOTHING;

-- Backfill: everyone holding the ADMIN role today joins the Admin group, so no admin loses access.
INSERT INTO "GroupMembership" ("id", "userId", "groupId", "addedBy")
SELECT 'gm_' || ur."userId", ur."userId", 'grp_admin', 'system:migration'
FROM "UserRole" ur
JOIN "Role" r ON r."id" = ur."roleId"
WHERE r."name" = 'ADMIN'
ON CONFLICT ("userId", "groupId") DO NOTHING;

-- Lockout guards, after the backfill. The app refuses these too (src/routes/admin/+page.server.ts);
-- the triggers also cover hand-run SQL from a one-off task. Not visible in schema.prisma.
CREATE FUNCTION "protect_system_group"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND OLD."isSystem" THEN
    RAISE EXCEPTION 'The protected group % cannot be deleted', OLD."slug";
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."isSystem" AND NOT NEW."isSystem" THEN
    RAISE EXCEPTION 'The protected group % cannot be made unprotected', OLD."slug";
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

CREATE TRIGGER "Group_protect_system"
BEFORE DELETE OR UPDATE ON "Group"
FOR EACH ROW EXECUTE FUNCTION "protect_system_group"();

-- Fires after each row change, seeing the whole statement's result: refuses any change that
-- leaves a protected group with no active member (it never blocks a group that was already empty).
CREATE FUNCTION "keep_system_group_member"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."removedAt" IS NULL
     AND EXISTS (SELECT 1 FROM "Group" g WHERE g."id" = OLD."groupId" AND g."isSystem")
     AND NOT EXISTS (SELECT 1 FROM "GroupMembership" m WHERE m."groupId" = OLD."groupId" AND m."removedAt" IS NULL) THEN
    RAISE EXCEPTION 'The protected group must keep at least one member';
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER "GroupMembership_keep_system_member"
AFTER UPDATE OR DELETE ON "GroupMembership"
FOR EACH ROW EXECUTE FUNCTION "keep_system_group_member"();
