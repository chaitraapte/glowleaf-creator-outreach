import {
  pgTable,
  text,
  integer,
  timestamp,
  boolean,
  pgEnum,
  serial,
  unique,
} from "drizzle-orm/pg-core";

export const inviteStatusEnum = pgEnum("invite_status", [
  "AWAITING_REPLY",
  "AWAITING_CLARIFICATION",
  "CONFIRMED",
  "DECLINED",
  "NO_RESPONSE",
  "ESCALATED",
]);

export const emailRoleEnum = pgEnum("email_role", [
  "system_to_creator",
  "creator_to_system",
  "system_to_manager",
]);

export const campaigns = pgTable("campaigns", {
  id: text("id").primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  fileName: text("file_name"),
  status: text("status").notNull().default("processing"),
});

export const creators = pgTable(
  "creators",
  {
    rowId: serial("row_id").primaryKey(),
    campaignId: text("campaign_id")
      .notNull()
      .references(() => campaigns.id),
    creatorId: text("creator_id").notNull(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    niche: text("niche"),
    standardFee: integer("standard_fee").notNull(),
    maxFee: integer("max_fee").notNull(),
  },
  (table) => [unique().on(table.campaignId, table.creatorId)]
);

export const invites = pgTable(
  "invites",
  {
  rowId: serial("row_id").primaryKey(),
  campaignId: text("campaign_id")
    .notNull()
    .references(() => campaigns.id),
  inviteId: text("invite_id").notNull(),
  creatorId: text("creator_id").notNull(),
  campaignName: text("campaign_name"),
  deliverables: text("deliverables"),
  postDeadline: text("post_deadline"),
  managerEmail: text("manager_email").notNull(),

  status: inviteStatusEnum("status").notNull().default("AWAITING_REPLY"),
  confirmedFee: integer("confirmed_fee"),

  counterSent: boolean("counter_sent").notNull().default(false),
  clarificationAsked: boolean("clarification_asked").notNull().default(false),
  reminderSent: boolean("reminder_sent").notNull().default(false),
  optedOut: boolean("opted_out").notNull().default(false),

  lastSystemActionAt: timestamp("last_system_action_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  },
  (table) => [unique().on(table.campaignId, table.inviteId)]
);

export const emails = pgTable("emails", {
  id: serial("id").primaryKey(),
  campaignId: text("campaign_id")
    .notNull()
    .references(() => campaigns.id),
  inviteId: text("invite_id"),
  role: emailRoleEnum("role").notNull(),
  toAddress: text("to_address").notNull(),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),

  // Real-email delivery tracking (Resend). Every email is always recorded
  // here regardless of whether real sending is configured - these columns
  // just additionally track whether a real send was attempted/succeeded,
  // so sending real email is strictly additive and never required for the
  // core simulated-email pipeline to work.
  realSendAttempted: boolean("real_send_attempted").notNull().default(false),
  realSendOk: boolean("real_send_ok"),
  realSendError: text("real_send_error"),
  realSendMessageId: text("real_send_message_id"),

  // RFC 822 Message-ID we set on an outbound Gmail send. Gmail's API silently
  // drops/replaces a client-supplied Message-ID header on send, so this is
  // NOT reliable for correlating replies (kept only for reference/debugging)
  // - gmailThreadId below is the real correlation key.
  rfc822MessageId: text("rfc822_message_id"),

  // Gmail's own thread identifier for an outbound send, returned directly by
  // the API (not a header, so Gmail can't silently drop it the way it does
  // Message-ID). An inbound reply's threadId is compared against this to
  // resolve which campaign/invite it belongs to.
  gmailThreadId: text("gmail_thread_id"),
});
