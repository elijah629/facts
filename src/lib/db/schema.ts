import {
  type AnyPgColumn,
  customType,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { ClassRankScore } from "@/lib/gradebook/class-rank-projection";
import type { HistoryFormat } from "@/lib/gradebook/history-chain";
import type { GradebookDelta, GradebookState } from "@/lib/gradebook/types";
import { user } from "./auth-schema";

export * from "./auth-schema";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});

export const revisionKind = pgEnum("gradebook_revision_kind", [
  "initial",
  "delta",
]);

export const gradebookStreams = pgTable(
  "gradebook_streams",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    storageFormat: text("storage_format")
      .$type<HistoryFormat>()
      .default("forward-v1")
      .notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [uniqueIndex("gradebook_streams_user_uidx").on(table.userId)],
);

export const gradebookHeads = pgTable(
  "gradebook_heads",
  {
    streamId: uuid("stream_id")
      .primaryKey()
      .references(() => gradebookStreams.id, { onDelete: "cascade" }),
    headRevisionId: uuid("head_revision_id").references(
      (): AnyPgColumn => gradebookRevisions.id,
      { onDelete: "set null" },
    ),
    headStateHash: text("head_state_hash"),
    headSequence: integer("head_sequence").default(-1).notNull(),
    currentState: jsonb("current_state").$type<GradebookState>(),
    activeSourceMessageId: text("active_source_message_id"),
    activeSourceEmailReceivedAt: timestamp("active_source_email_received_at", {
      withTimezone: true,
    }),
    encryptedActiveFactsUrl: text("encrypted_active_facts_url"),
    activeSourceDiscoveredAt: timestamp("active_source_discovered_at", {
      withTimezone: true,
    }),
    lastGmailScanAt: timestamp("last_gmail_scan_at", { withTimezone: true }),
    lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
    lastSuccessfulFetchAt: timestamp("last_successful_fetch_at", {
      withTimezone: true,
    }),
    rankCohort: text("rank_cohort"),
    rankStudentKey: text("rank_student_key"),
    rankGpa: integer("rank_gpa"),
    classRankConsentKey: text("class_rank_consent_key"),
    classRankScores: jsonb("class_rank_scores").$type<ClassRankScore[]>(),
    lastErrorCode: text("last_error_code"),
    lastErrorMessage: text("last_error_message"),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("gradebook_heads_rank_cohort_idx").on(
      table.rankCohort,
      table.lastSuccessfulFetchAt,
    ),
  ],
);

export const gradebookRevisions = pgTable(
  "gradebook_revisions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    streamId: uuid("stream_id")
      .notNull()
      .references(() => gradebookStreams.id, { onDelete: "cascade" }),
    sequence: integer("sequence").notNull(),
    kind: revisionKind("kind").notNull(),
    data: jsonb("data").$type<GradebookState | GradebookDelta>(),
    packedDelta: bytea("packed_delta"),
    windowStartedAt: timestamp("window_started_at", { withTimezone: true }),
    stateHash: text("state_hash").notNull(),
    observedAt: timestamp("observed_at", { withTimezone: true }).notNull(),
    sourceMessageId: text("source_message_id"),
    sourceEmailReceivedAt: timestamp("source_email_received_at", {
      withTimezone: true,
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("gradebook_revisions_stream_sequence_uidx").on(
      table.streamId,
      table.sequence,
    ),
    index("gradebook_revisions_stream_observed_idx").on(
      table.streamId,
      table.observedAt,
    ),
  ],
);

export const gradebookPeriods = pgTable(
  "gradebook_periods",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    streamId: uuid("stream_id")
      .notNull()
      .references(() => gradebookStreams.id, { onDelete: "cascade" }),
    yearStart: integer("year_start").notNull(),
    yearEnd: integer("year_end").notNull(),
    term: text("term").notNull(),
    latestRevisionId: uuid("latest_revision_id")
      .notNull()
      .references(() => gradebookRevisions.id, { onDelete: "cascade" }),
    latestSequence: integer("latest_sequence").notNull(),
    latestStateHash: text("latest_state_hash").notNull(),
    latestObservedAt: timestamp("latest_observed_at", {
      withTimezone: true,
    }).notNull(),
    latestState: jsonb("latest_state").$type<GradebookState>().notNull(),
    closingRevisionId: uuid("closing_revision_id").references(
      () => gradebookRevisions.id,
      { onDelete: "cascade" },
    ),
    closingSequence: integer("closing_sequence"),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    closingState: jsonb("closing_state").$type<GradebookState>(),
  },
  (table) => [
    uniqueIndex("gradebook_periods_stream_year_term_uidx").on(
      table.streamId,
      table.yearStart,
      table.yearEnd,
      table.term,
    ),
  ],
);

export const gradebookPeriodRevisions = pgTable(
  "gradebook_period_revisions",
  {
    revisionId: uuid("revision_id")
      .primaryKey()
      .references(() => gradebookRevisions.id, { onDelete: "cascade" }),
    periodId: uuid("period_id")
      .notNull()
      .references(() => gradebookPeriods.id, { onDelete: "cascade" }),
    sequence: integer("sequence").notNull(),
    observedAt: timestamp("observed_at", { withTimezone: true }).notNull(),
    stateHash: text("state_hash").notNull(),
    reverseDelta: bytea("reverse_delta"),
  },
  (table) => [
    uniqueIndex("gradebook_period_revisions_period_sequence_uidx").on(
      table.periodId,
      table.sequence,
    ),
  ],
);

export const gradebookPeriodCheckpoints = pgTable(
  "gradebook_period_checkpoints",
  {
    streamId: uuid("stream_id")
      .primaryKey()
      .references(() => gradebookStreams.id, { onDelete: "cascade" }),
    throughSequence: integer("through_sequence").notNull(),
  },
);
