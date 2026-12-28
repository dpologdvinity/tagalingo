-- Prefix search (`searchLearners`): LIKE 'abc%' can only use an index built with text_pattern_ops unless the
-- database collation is C. Prisma's schema cannot express operator classes, and its migrate diff would keep
-- proposing to drop a plain-column one, so both are expression indexes (which it ignores). The queries must
-- match them: lower(username) LIKE ... and lower(name) LIKE ...
CREATE INDEX "User_lower_username_prefix_idx" ON "User" (lower("username") text_pattern_ops);
CREATE INDEX "User_lower_name_prefix_idx" ON "User" (lower("name") text_pattern_ops);
