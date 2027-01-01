import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const children = sqliteTable("children", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  color: text("color").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const books = sqliteTable("books", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  isbn: text("isbn"),
  title: text("title").notNull(),
  author: text("author").notNull().default(""),
  publisher: text("publisher").notNull().default(""),
  pages: integer("pages"),
  // "ko" | "en" | "other", 빈 문자열이면 제목으로 추정한다.
  language: text("language").notNull().default(""),
  // 분야(예: 과학, 이야기·문학), 빈 문자열이면 미분류.
  category: text("category").notNull().default(""),
  coverBlobKey: text("cover_blob_key"),
  description: text("description").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const records = sqliteTable("records", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  childId: integer("child_id").notNull(),
  bookId: integer("book_id").notNull(),
  status: text("status", { enum: ["done", "reading", "want"] })
    .notNull()
    .default("done"),
  rating: integer("rating").notNull().default(0),
  // 읽는 중일 때 지금까지 읽은 쪽수.
  currentPage: integer("current_page").notNull().default(0),
  memo: text("memo").notNull().default(""),
  readDate: text("read_date").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// 독서 타이머 한 번: 시작을 누르면 행이 생기고(ended_at 없음 = 읽는 중),
// 끝을 누르면 걸린 초가 seconds에 적힌다. date는 시작한 날(기기 날짜)로,
// 하루·한 달 누적은 이 날짜 기준으로 센다. 시작·끝 시각은 화면에 보여주지 않는다.
export const readingSessions = sqliteTable("reading_sessions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  childId: integer("child_id").notNull(),
  date: text("date").notNull(),
  startedAt: integer("started_at", { mode: "timestamp_ms" }).notNull(),
  endedAt: integer("ended_at", { mode: "timestamp_ms" }),
  seconds: integer("seconds").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// 독서 하이퍼랩스 한 편: 읽는 동안 몇 초 간격으로 찍은 화면을 짧은 영상으로
// 이어 붙인 것. 영상 바이트는 blob에 두고 DB에는 키만 적는다. seconds는
// 실제 읽은 시간, date는 찍은 날(기기 날짜)이다.
export const hyperlapses = sqliteTable("hyperlapses", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  childId: integer("child_id").notNull(),
  date: text("date").notNull(),
  seconds: integer("seconds").notNull().default(0),
  videoBlobKey: text("video_blob_key").notNull(),
  mimeType: text("mime_type").notNull().default("video/webm"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});
