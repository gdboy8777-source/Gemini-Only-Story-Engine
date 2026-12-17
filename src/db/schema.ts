import { integer, jsonb, pgTable, serial, text, timestamp, varchar } from "drizzle-orm/pg-core";
import type { ScriptLine } from "@/lib/parser";

export const characters = pgTable("characters", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 80 }).notNull().unique(),
  voice: varchar("voice", { length: 40 }).notNull().default("Kore"),
  style: text("style"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const stories = pgTable("stories", {
  id: serial("id").primaryKey(),
  title: varchar("title", { length: 200 }).notNull(),
  script: text("script").notNull(),
  maxChars: integer("max_chars").notNull().default(1500),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const segments = pgTable("segments", {
  id: serial("id").primaryKey(),
  storyId: integer("story_id")
    .notNull()
    .references(() => stories.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  speakers: jsonb("speakers").$type<string[]>().notNull(),
  text: text("text").notNull(),
  lines: jsonb("lines").$type<ScriptLine[]>(),
  charCount: integer("char_count").notNull().default(0),
  status: varchar("status", { length: 20 }).notNull().default("pending"),
  audioFile: text("audio_file"),
  voiceSig: text("voice_sig"),
  error: text("error"),
  attempts: integer("attempts").notNull().default(0),
});

export const settings = pgTable("settings", {
  key: varchar("key", { length: 60 }).primaryKey(),
  value: text("value").notNull(),
});

export type Character = typeof characters.$inferSelect;
export type Story = typeof stories.$inferSelect;
export type Segment = typeof segments.$inferSelect;
