// 페이지로그 — 바코드로 책을 조회해 아이별 독서 기록을 남긴다.
//
// 책 정보 조회 순서: 이미 저장된 책 → 알라딘 → (없거나 정보가 비면)
// 교보문고·Google Books·OpenLibrary·네이버 도서를 병렬로 찾아 빈칸을 채운다.
// 조회 결과는 저장 전에 사용자가 확인·수정하는 초안이며, 표지는 바이트를
// 내려받아 blob으로 소유한다(원격 URL을 직접 렌더링하지 않는다).

import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { asc, desc, eq } from "drizzle-orm";
import * as schema from "./schema";
import { SYNCED_FILE_HASHES } from "./syncedVersion";

const statusSchema = z.enum(["done", "reading", "want"]);
const languageSchema = z.enum(["ko", "en", "other"]);
type Language = z.infer<typeof languageSchema>;

const bookDraftSchema = z.object({
  isbn: z.string().nullable(),
  title: z.string(),
  author: z.string(),
  publisher: z.string(),
  pages: z.number().nullable(),
  description: z.string(),
  language: languageSchema,
  category: z.string(),
  coverBlobKey: z.string().nullable(),
  coverUrl: z.string().nullable(),
});

const childSchema = z.object({
  id: z.number(),
  name: z.string(),
  color: z.string(),
});

const recordSchema = z.object({
  id: z.number(),
  childId: z.number(),
  status: statusSchema,
  rating: z.number(),
  currentPage: z.number(),
  memo: z.string(),
  readDate: z.string(),
  book: z.object({
    id: z.number(),
    isbn: z.string().nullable(),
    title: z.string(),
    author: z.string(),
    publisher: z.string(),
    pages: z.number().nullable(),
    description: z.string(),
    language: languageSchema,
    category: z.string(),
    coverUrl: z.string().nullable(),
  }),
});

type BookDraft = z.infer<typeof bookDraftSchema>;

const latestCommitSchema = z.object({
  sha: z.string(),
  message: z.string(),
  date: z.string(),
  url: z.string(),
});

const versionStatusSchema = z.enum(["up-to-date", "update-available", "unknown"]);

const versionCheckResponse = z.object({
  status: versionStatusSchema,
  changedFiles: z.array(z.string()),
  latestCommit: latestCommitSchema.nullable(),
  checkedAt: z.string(),
  syncRequested: z.boolean(),
  canRequestSync: z.boolean(),
});
type VersionCheck = z.infer<typeof versionCheckResponse>;
type VersionCheckCore = Omit<VersionCheck, "syncRequested" | "canRequestSync">;

const CHILD_COLORS = ["#a44a3f", "#3e6b5a", "#b08d3e", "#46586e", "#6e4a5e", "#7a5a34"];

// 독서 타이머 한 번. running이면 startedAt부터 지금까지가 흐르는 중이고,
// 끝나면 seconds에 걸린 시간이 적힌다. 시작·끝 시각 자체는 화면에 안 보여준다.
const sessionSchema = z.object({
  id: z.number(),
  childId: z.number(),
  date: z.string(),
  startedAt: z.number(),
  running: z.boolean(),
  seconds: z.number(),
});

// 독서 하이퍼랩스 한 편. videoUrl은 blob 주소로, 못 불러오면 null이다.
const hyperlapseSchema = z.object({
  id: z.number(),
  childId: z.number(),
  date: z.string(),
  seconds: z.number(),
  mimeType: z.string(),
  videoUrl: z.string().nullable(),
});

export const Actions = {
  getState: defineAction({
    description:
      "아이 목록, 전체 독서 기록(책 정보·표지 포함), 독서 타이머 기록, 독서 하이퍼랩스 영상을 최신순으로 가져온다.",
    request: z.object({}),
    response: z.object({
      children: z.array(childSchema),
      records: z.array(recordSchema),
      sessions: z.array(sessionSchema),
      hyperlapses: z.array(hyperlapseSchema),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      await seedChildrenOnce(ctx);
      const childRows = await db.select().from(schema.children).orderBy(asc(schema.children.id));
      const recordRows = await db
        .select()
        .from(schema.records)
        .orderBy(desc(schema.records.readDate), desc(schema.records.id))
        .limit(2000);
      const bookRows = await db.select().from(schema.books);
      const bookById = new Map(bookRows.map((b) => [b.id, b]));
      const sessionRows = await db
        .select()
        .from(schema.readingSessions)
        .orderBy(desc(schema.readingSessions.id))
        .limit(3000);
      const hyperlapseRows = await db
        .select()
        .from(schema.hyperlapses)
        .orderBy(desc(schema.hyperlapses.id))
        .limit(500);

      const coverUrlByKey = new Map<string, string>();
      await Promise.all(
        [...new Set(bookRows.map((b) => b.coverBlobKey).filter((k): k is string => !!k))].map(
          async (key) => {
            try {
              coverUrlByKey.set(key, await ctx.blobs.getUrl(key));
            } catch {
              // 표지를 못 불러오면 표지 없는 상태로 렌더링한다.
            }
          },
        ),
      );

      const videoUrlByKey = new Map<string, string>();
      await Promise.all(
        hyperlapseRows.map(async (h) => {
          try {
            videoUrlByKey.set(h.videoBlobKey, await ctx.blobs.getUrl(h.videoBlobKey));
          } catch {
            // 영상을 못 불러오면 재생 없이 목록에만 남긴다.
          }
        }),
      );

      return {
        children: childRows.map((c) => ({ id: c.id, name: c.name, color: c.color })),
        hyperlapses: hyperlapseRows.map((h) => ({
          id: h.id,
          childId: h.childId,
          date: h.date,
          seconds: h.seconds,
          mimeType: h.mimeType,
          videoUrl: videoUrlByKey.get(h.videoBlobKey) ?? null,
        })),
        sessions: sessionRows.map((s) => ({
          id: s.id,
          childId: s.childId,
          date: s.date,
          startedAt: s.startedAt.getTime(),
          running: s.endedAt === null,
          seconds: s.seconds,
        })),
        records: recordRows.flatMap((r) => {
          const book = bookById.get(r.bookId);
          if (!book) return [];
          return [
            {
              id: r.id,
              childId: r.childId,
              status: r.status,
              rating: r.rating,
              currentPage: r.currentPage,
              memo: r.memo,
              readDate: r.readDate,
              book: {
                id: book.id,
                isbn: book.isbn,
                title: book.title,
                author: book.author,
                publisher: book.publisher,
                pages: book.pages,
                description: book.description,
                language: resolveLanguage(book.language, book.title),
                category: book.category,
                coverUrl: book.coverBlobKey
                  ? (coverUrlByKey.get(book.coverBlobKey) ?? null)
                  : null,
              },
            },
          ];
        }),
      };
    },
  }),

  checkLatestVersion: defineAction({
    description:
      "GitHub 저장소(Rlatjddn12/pagelog) main의 앱 소스와 지금 앱에 내장된 소스 해시를 비교해 새 버전이 있는지 확인한다. 앱을 열 때 자동으로 호출된다.",
    request: z.object({ force: z.boolean().optional() }),
    response: versionCheckResponse,
    async handler(ctx, args): Promise<VersionCheck> {
      const core = await checkVersion(ctx, args.force === true);
      return {
        ...core,
        syncRequested: await isSyncRequested(ctx, core.latestCommit?.sha ?? null),
        canRequestSync: ctx.viewer?.isOwner === true,
      };
    },
  }),

  requestLatestSync: defineAction({
    description:
      "GitHub에 새 버전이 있을 때, 사용자의 Muse에게 최신 소스를 받아 이 앱에 반영해 달라고 요청한다. 앱 주인만 호출할 수 있다.",
    request: z.object({}),
    response: z.object({
      ok: z.boolean(),
      alreadyRequested: z.boolean(),
      status: versionStatusSchema,
      message: z.string(),
    }),
    async handler(ctx) {
      if (ctx.viewer?.isOwner !== true) {
        throw new Error("앱 주인만 업데이트를 요청할 수 있어요.");
      }
      const core = await checkVersion(ctx, true);
      if (core.status === "up-to-date") {
        return {
          ok: true,
          alreadyRequested: false,
          status: core.status,
          message: "이미 최신 버전이에요.",
        };
      }
      if (core.status === "unknown") {
        return {
          ok: false,
          alreadyRequested: false,
          status: core.status,
          message: "GitHub에서 최신 버전을 확인하지 못했어요. 잠시 뒤 다시 시도해 주세요.",
        };
      }
      const sha = core.latestCommit?.sha ?? "unknown";
      if (await isSyncRequested(ctx, core.latestCommit?.sha ?? null)) {
        return {
          ok: true,
          alreadyRequested: true,
          status: core.status,
          message: "이미 업데이트를 요청했어요. 완료되면 앱을 다시 열어 주세요.",
        };
      }
      const result = await ctx.agent.spawnTask(
        [
          "페이지로그 앱 업데이트 요청입니다. 사용자가 앱 안에서 '최신 버전으로 업데이트' 버튼을 눌렀습니다.",
          `GitHub 저장소 Rlatjddn12/pagelog의 main 브랜치 최신 커밋(${sha})이 현재 Muse 앱(페이지로그, slug: keoganeun-aideul-dogseogirog)에 아직 반영되지 않은 상태입니다. 저장소의 최신 소스를 받아 이 앱에 반영해 주세요.`,
          "절차:",
          "1) 앱 폴더의 AGENTS.md와 저장소 CONTRIBUTING.md의 작업 규칙을 먼저 읽으세요.",
          "2) 원격 main의 최신 커밋과 변경 파일을 확인하고, 로컬에만 있는 더 새 변경이 있으면 덮어쓰지 말고 양쪽을 살려 합치세요.",
          "3) 독서 기록 데이터(app.db, blobs/)는 절대 건드리지 마세요.",
          "4) 반영 후 `node scripts/update-synced-version.mjs`를 실행해 동기화 해시를 갱신하고, 앱을 빌드해 검증하세요.",
          "5) 로컬에서 합친 내용이 있으면 GitHub에도 커밋해 양쪽을 같은 상태로 맞추세요.",
          "6) 끝나면 사용자에게 무엇이 업데이트됐는지 알려 주세요. 이미 최신 상태이면 아무것도 바꾸지 말고 그 사실만 알려 주세요.",
        ].join("\n"),
        { dedupeKey: `pagelog-sync-${sha}` },
      );
      if (!result.ok) {
        throw new Error("업데이트 요청을 보내지 못했어요. Muse에게 '업데이트 해'라고 말해 주세요.");
      }
      await saveSetting(
        ctx,
        "version_sync_request",
        JSON.stringify({ sha, requestedAtMs: Date.now() }),
      ).catch(() => undefined);
      ctx.invalidateQueries();
      return {
        ok: true,
        alreadyRequested: false,
        status: core.status,
        message: "업데이트를 요청했어요. 완료되면 앱을 다시 열어 주세요.",
      };
    },
  }),

  lookupIsbn: defineAction({
    description:
      "ISBN으로 책 정보(제목·저자·출판사·쪽수·표지)를 조회해 저장 전 확인용 초안을 돌려준다. 알라딘에서 못 찾으면 교보문고·Google Books·OpenLibrary·네이버 도서에서도 찾는다. 어디에서도 찾지 못하면 found=false.",
    request: z.object({ isbn: z.string().trim().min(10).max(20) }),
    response: z.object({
      found: z.boolean(),
      source: z.enum(["saved", "aladin", "kyobo", "googlebooks", "openlibrary", "naver", "nlk", "none"]),
      isbn: z.string(),
      book: bookDraftSchema.nullable(),
      recordedChildIds: z.array(z.number()),
    }),
    async handler(ctx, args) {
      const isbn = normalizeIsbn(args.isbn);
      if (!isbn) {
        return { found: false, source: "none" as const, isbn: args.isbn, book: null, recordedChildIds: [] };
      }
      const db = ctx.db<typeof schema>();

      const existing = await db
        .select()
        .from(schema.books)
        .where(eq(schema.books.isbn, isbn))
        .limit(1);
      const savedBook = existing[0];
      let recordedChildIds: number[] = [];
      if (savedBook) {
        const recs = await db
          .select()
          .from(schema.records)
          .where(eq(schema.records.bookId, savedBook.id));
        recordedChildIds = [...new Set(recs.map((r) => r.childId))];
        return {
          found: true,
          source: "saved" as const,
          isbn,
          book: {
            isbn,
            title: savedBook.title,
            author: savedBook.author,
            publisher: savedBook.publisher,
            pages: savedBook.pages,
            description: savedBook.description,
            language: resolveLanguage(savedBook.language, savedBook.title),
            category: savedBook.category,
            coverBlobKey: savedBook.coverBlobKey,
            coverUrl: savedBook.coverBlobKey
              ? await ctx.blobs.getUrl(savedBook.coverBlobKey).catch(() => null)
              : null,
          },
          recordedChildIds,
        };
      }

      const fromAladin = await lookupAladin(ctx, isbn).catch(() => null);
      const aladinComplete =
        fromAladin !== null &&
        fromAladin.coverBlobKey !== null &&
        fromAladin.pages !== null &&
        fromAladin.author !== "";
      if (fromAladin && aladinComplete) {
        return { found: true, source: "aladin" as const, isbn, book: fromAladin, recordedChildIds };
      }

      // 알라딘에 없거나 표지·쪽수·저자가 비면 다른 곳들을 한꺼번에 찾아본다.
      const [fromKyobo, fromGoogleBooks, fromOpenLibrary, fromNaver] = await Promise.all([
        lookupKyobo(ctx, isbn).catch(() => null),
        lookupGoogleBooks(ctx, isbn).catch(() => null),
        lookupOpenLibrary(ctx, isbn).catch(() => null),
        lookupNaver(ctx, isbn).catch(() => null),
      ]);
      const candidates = [
        { source: "aladin" as const, draft: fromAladin, trusted: true },
        { source: "kyobo" as const, draft: fromKyobo, trusted: true },
        { source: "googlebooks" as const, draft: fromGoogleBooks, trusted: true },
        { source: "openlibrary" as const, draft: fromOpenLibrary, trusted: true },
        // 네이버는 ISBN 정확 일치를 확인할 수 없어 마지막 수단으로만 쓴다.
        { source: "naver" as const, draft: fromNaver, trusted: false },
      ];
      const primary = candidates.find((c) => c.draft !== null);
      if (!primary?.draft) {
        return { found: false, source: "none" as const, isbn, book: null, recordedChildIds };
      }
      const others = candidates
        .filter((c) => c !== primary && c.draft !== null)
        .map((c) => ({ draft: c.draft as BookDraft, trusted: c.trusted }));
      return {
        found: true,
        source: primary.source,
        isbn,
        book: mergeDrafts(primary.draft, others),
        recordedChildIds,
      };
    },
  }),

  saveRecord: defineAction({
    description: "책(신규면 함께 저장)과 아이의 독서 기록을 저장한다.",
    request: z.object({
      childId: z.number().int().positive(),
      book: z.object({
        isbn: z.string().trim().max(20).nullable(),
        title: z.string().trim().min(1, "책 제목을 입력해 주세요.").max(200),
        author: z.string().trim().max(200),
        publisher: z.string().trim().max(200),
        pages: z.number().int().positive().max(100000).nullable(),
        description: z.string().max(2000),
        language: languageSchema,
        category: z.string().trim().max(30),
        coverBlobKey: z.string().max(200).nullable(),
      }),
      status: statusSchema,
      rating: z.number().int().min(0).max(5),
      currentPage: z.number().int().min(0).max(100000),
      memo: z.string().trim().max(500),
      readDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    }),
    response: z.object({ recordId: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const isbn = args.book.isbn ? normalizeIsbn(args.book.isbn) : null;

      let bookId: number | undefined;
      if (isbn) {
        const existing = await db
          .select()
          .from(schema.books)
          .where(eq(schema.books.isbn, isbn))
          .limit(1);
        bookId = existing[0]?.id;
        if (bookId) {
          // 사용자가 확인 화면에서 고친 정보를 책 정보에도 반영한다.
          await db
            .update(schema.books)
            .set({
              title: args.book.title,
              author: args.book.author,
              publisher: args.book.publisher,
              pages: args.book.pages,
              description: args.book.description,
              language: args.book.language,
              category: args.book.category,
              ...(args.book.coverBlobKey ? { coverBlobKey: args.book.coverBlobKey } : {}),
            })
            .where(eq(schema.books.id, bookId));
        }
      }
      if (!bookId) {
        const [inserted] = await db
          .insert(schema.books)
          .values({
            isbn,
            title: args.book.title,
            author: args.book.author,
            publisher: args.book.publisher,
            pages: args.book.pages,
            description: args.book.description,
            language: args.book.language,
            category: args.book.category,
            coverBlobKey: args.book.coverBlobKey,
          })
          .returning({ id: schema.books.id });
        if (!inserted) throw new Error("책을 저장하지 못했어요.");
        bookId = inserted.id;
      }

      const [record] = await db
        .insert(schema.records)
        .values({
          childId: args.childId,
          bookId,
          status: args.status,
          rating: args.rating,
          currentPage: clampCurrentPage(args.status, args.currentPage, args.book.pages),
          memo: args.memo,
          readDate: args.readDate,
        })
        .returning({ id: schema.records.id });
      if (!record) throw new Error("기록을 저장하지 못했어요.");
      ctx.invalidateQueries();
      return { recordId: record.id };
    },
  }),

  updateRecord: defineAction({
    description: "독서 기록과 연결된 책 정보를 수정한다.",
    request: z.object({
      recordId: z.number().int().positive(),
      childId: z.number().int().positive(),
      title: z.string().trim().min(1, "책 제목을 입력해 주세요.").max(200),
      author: z.string().trim().max(200),
      publisher: z.string().trim().max(200),
      pages: z.number().int().positive().max(100000).nullable(),
      language: languageSchema,
      category: z.string().trim().max(30),
      status: statusSchema,
      rating: z.number().int().min(0).max(5),
      currentPage: z.number().int().min(0).max(100000),
      memo: z.string().trim().max(500),
      readDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.records)
        .where(eq(schema.records.id, args.recordId))
        .limit(1);
      const record = rows[0];
      if (!record) throw new Error("기록을 찾을 수 없어요.");
      await db.batch([
        db
          .update(schema.records)
          .set({
            childId: args.childId,
            status: args.status,
            rating: args.rating,
            currentPage: clampCurrentPage(args.status, args.currentPage, args.pages),
            memo: args.memo,
            readDate: args.readDate,
          })
          .where(eq(schema.records.id, args.recordId)),
        db
          .update(schema.books)
          .set({
            title: args.title,
            author: args.author,
            publisher: args.publisher,
            pages: args.pages,
            language: args.language,
            category: args.category,
          })
          .where(eq(schema.books.id, record.bookId)),
      ]);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  updateProgress: defineAction({
    description:
      "읽는 중인 책의 지금까지 읽은 쪽수를 저장한다. 마지막 쪽에 닿거나 finish=true면 다 읽은 것으로 바꾼다.",
    request: z.object({
      recordId: z.number().int().positive(),
      currentPage: z.number().int().min(0).max(100000),
      finish: z.boolean().optional(),
    }),
    response: z.object({ ok: z.boolean(), status: statusSchema, currentPage: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.records)
        .where(eq(schema.records.id, args.recordId))
        .limit(1);
      const record = rows[0];
      if (!record) throw new Error("기록을 찾을 수 없어요.");
      const bookRows = await db
        .select()
        .from(schema.books)
        .where(eq(schema.books.id, record.bookId))
        .limit(1);
      const pages = bookRows[0]?.pages ?? null;

      let currentPage = Math.max(0, args.currentPage);
      if (pages) currentPage = Math.min(currentPage, pages);
      const finished = args.finish === true || (pages !== null && currentPage >= pages);
      const status = finished ? "done" : currentPage > 0 ? "reading" : record.status;
      if (finished && pages) currentPage = pages;

      await db
        .update(schema.records)
        .set({
          currentPage,
          status,
          ...(finished ? { readDate: todayISO() } : {}),
        })
        .where(eq(schema.records.id, args.recordId));
      ctx.invalidateQueries();
      return { ok: true, status, currentPage };
    },
  }),

  deleteRecord: defineAction({
    description: "독서 기록 한 건을 삭제한다.",
    request: z.object({ recordId: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.records).where(eq(schema.records.id, args.recordId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  addChild: defineAction({
    description: "아이 프로필을 추가한다.",
    request: z.object({
      name: z.string().trim().min(1, "아이 이름을 입력해 주세요.").max(20),
      color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    }),
    response: z.object({ child: childSchema }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [inserted] = await db
        .insert(schema.children)
        .values({ name: args.name, color: args.color })
        .returning();
      if (!inserted) throw new Error("아이를 추가하지 못했어요.");
      ctx.invalidateQueries();
      return { child: { id: inserted.id, name: inserted.name, color: inserted.color } };
    },
  }),

  updateChild: defineAction({
    description: "아이 이름과 색상을 수정한다.",
    request: z.object({
      childId: z.number().int().positive(),
      name: z.string().trim().min(1, "아이 이름을 입력해 주세요.").max(20),
      color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.children)
        .set({ name: args.name, color: args.color })
        .where(eq(schema.children.id, args.childId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteChild: defineAction({
    description: "아이 프로필과 그 아이의 독서 기록·타이머 기록·하이퍼랩스를 모두 삭제한다.",
    request: z.object({ childId: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db.batch([
        db.delete(schema.records).where(eq(schema.records.childId, args.childId)),
        db
          .delete(schema.readingSessions)
          .where(eq(schema.readingSessions.childId, args.childId)),
        db.delete(schema.hyperlapses).where(eq(schema.hyperlapses.childId, args.childId)),
        db.delete(schema.children).where(eq(schema.children.id, args.childId)),
      ]);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  startTimer: defineAction({
    description:
      "아이의 독서 타이머를 시작한다. 이미 켜져 있으면 그 타이머를 그대로 돌려준다. date는 기기 기준 오늘 날짜로, 하루·한 달 누적의 기준이 된다.",
    request: z.object({
      childId: z.number().int().positive(),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    }),
    response: z.object({ session: sessionSchema }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const child = await db
        .select()
        .from(schema.children)
        .where(eq(schema.children.id, args.childId))
        .limit(1);
      if (!child[0]) throw new Error("아이를 찾지 못했어요.");
      const running = await runningSession(ctx, args.childId);
      if (running) return { session: toSession(running) };
      const [inserted] = await db
        .insert(schema.readingSessions)
        .values({ childId: args.childId, date: args.date, startedAt: new Date() })
        .returning();
      if (!inserted) throw new Error("타이머를 시작하지 못했어요.");
      ctx.invalidateQueries();
      return { session: toSession(inserted) };
    },
  }),

  stopTimer: defineAction({
    description:
      "아이의 독서 타이머를 끝내고 걸린 시간을 그날 기록으로 저장한다. 켜진 타이머가 없으면 seconds 0을 돌려준다.",
    request: z.object({ childId: z.number().int().positive() }),
    response: z.object({ seconds: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const running = await runningSession(ctx, args.childId);
      if (!running) return { seconds: 0 };
      const now = new Date();
      const seconds = Math.max(0, Math.round((now.getTime() - running.startedAt.getTime()) / 1000));
      await db
        .update(schema.readingSessions)
        .set({ endedAt: now, seconds })
        .where(eq(schema.readingSessions.id, running.id));
      ctx.invalidateQueries();
      return { seconds };
    },
  }),

  cancelTimer: defineAction({
    description: "켜져 있는 독서 타이머를 기록하지 않고 버린다(잘못 눌렀거나 끄는 걸 잊었을 때).",
    request: z.object({ childId: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const running = await runningSession(ctx, args.childId);
      if (running) {
        await db
          .delete(schema.readingSessions)
          .where(eq(schema.readingSessions.id, running.id));
        ctx.invalidateQueries();
      }
      return { ok: true };
    },
  }),

  saveHyperlapse: defineAction({
    description:
      "읽는 동안 찍은 하이퍼랩스 영상을 아이 기록으로 저장한다. 영상은 base64로 받아 blob에 보관한다.",
    request: z.object({
      childId: z.number().int().positive(),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      seconds: z.number().int().min(0).max(86400),
      mimeType: z.enum(["video/webm", "video/mp4"]),
      dataBase64: z.string().min(1).max(40_000_000),
    }),
    response: z.object({ hyperlapse: hyperlapseSchema }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const child = await db
        .select()
        .from(schema.children)
        .where(eq(schema.children.id, args.childId))
        .limit(1);
      if (!child[0]) throw new Error("아이를 찾지 못했어요.");
      const bytes = Uint8Array.from(atob(args.dataBase64), (c) => c.charCodeAt(0));
      if (bytes.byteLength < 1024 || bytes.byteLength > 30_000_000) {
        throw new Error("영상 크기가 맞지 않아 저장하지 못했어요.");
      }
      const ext = args.mimeType === "video/mp4" ? "mp4" : "webm";
      const key = `hyperlapses/${args.childId}-${Date.now()}.${ext}`;
      await ctx.blobs.put(key, bytes, { contentType: args.mimeType });
      const [inserted] = await db
        .insert(schema.hyperlapses)
        .values({
          childId: args.childId,
          date: args.date,
          seconds: args.seconds,
          videoBlobKey: key,
          mimeType: args.mimeType,
        })
        .returning();
      if (!inserted) throw new Error("하이퍼랩스를 저장하지 못했어요.");
      ctx.invalidateQueries();
      return {
        hyperlapse: {
          id: inserted.id,
          childId: inserted.childId,
          date: inserted.date,
          seconds: inserted.seconds,
          mimeType: inserted.mimeType,
          videoUrl: await ctx.blobs.getUrl(key).catch(() => null),
        },
      };
    },
  }),

  deleteHyperlapse: defineAction({
    description: "저장된 독서 하이퍼랩스 영상 한 편을 삭제한다.",
    request: z.object({ hyperlapseId: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.hyperlapses)
        .where(eq(schema.hyperlapses.id, args.hyperlapseId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteSession: defineAction({
    description: "저장된 독서 타이머 기록 한 건을 삭제한다(누적 시간에서도 빠진다).",
    request: z.object({ sessionId: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.readingSessions)
        .where(eq(schema.readingSessions.id, args.sessionId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
} satisfies ActionsModule;

type SessionRow = typeof schema.readingSessions.$inferSelect;

function toSession(row: SessionRow): z.infer<typeof sessionSchema> {
  return {
    id: row.id,
    childId: row.childId,
    date: row.date,
    startedAt: row.startedAt.getTime(),
    running: row.endedAt === null,
    seconds: row.seconds,
  };
}

async function runningSession(ctx: Ctx, childId: number): Promise<SessionRow | null> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.readingSessions)
    .where(eq(schema.readingSessions.childId, childId))
    .orderBy(desc(schema.readingSessions.id))
    .limit(20);
  return rows.find((r) => r.endedAt === null) ?? null;
}

// ── 최신 버전 확인 ──────────────────────────────────────────────
// 다른 에이전트·사람이 GitHub(Rlatjddn12/pagelog main)에서 앱 소스를 고치면,
// 앱을 열 때 그 파일들을 받아 내장 해시(syncedVersion.ts)와 비교해 알린다.
// GitHub API는 비인증 요청 한도가 낮아(공유 IP에서 403 확인) 쓰지 않고,
// raw 파일과 커밋 Atom 피드를 쓴다. 확인 결과는 5분간 캐시한다.

const GITHUB_REPO = "Rlatjddn12/pagelog";
const VERSION_CACHE_TTL_MS = 5 * 60 * 1000;
const SYNC_REQUEST_TTL_MS = 12 * 60 * 60 * 1000;

async function checkVersion(ctx: Ctx, force: boolean): Promise<VersionCheckCore> {
  if (!force) {
    const cached = await readSetting(ctx, "version_check_cache").catch(() => null);
    if (cached) {
      try {
        const parsed = JSON.parse(cached) as { checkedAtMs?: number; core?: VersionCheckCore };
        if (
          parsed.core &&
          typeof parsed.checkedAtMs === "number" &&
          Date.now() - parsed.checkedAtMs < VERSION_CACHE_TTL_MS
        ) {
          return parsed.core;
        }
      } catch {
        // 캐시가 깨졌으면 새로 확인한다.
      }
    }
  }

  const [latestCommit, fileResults] = await Promise.all([
    fetchLatestCommit().catch(() => null),
    Promise.all(
      Object.entries(SYNCED_FILE_HASHES).map(async ([path, expectedHash]) => {
        try {
          const res = await fetch(
            `https://raw.githubusercontent.com/${GITHUB_REPO}/main/${path}?t=${Date.now()}`,
            { headers: FETCH_HEADERS, signal: AbortSignal.timeout(10000) },
          );
          if (res.status === 404) return { path, state: "changed" as const };
          if (!res.ok) return { path, state: "failed" as const };
          const hash = await sha256Hex(await res.arrayBuffer());
          return { path, state: hash === expectedHash ? ("same" as const) : ("changed" as const) };
        } catch {
          return { path, state: "failed" as const };
        }
      }),
    ),
  ]);

  const changedFiles = fileResults.filter((r) => r.state === "changed").map((r) => r.path);
  const failedCount = fileResults.filter((r) => r.state === "failed").length;
  const status: VersionCheckCore["status"] =
    changedFiles.length > 0 ? "update-available" : failedCount > 0 ? "unknown" : "up-to-date";
  const core: VersionCheckCore = {
    status,
    changedFiles,
    latestCommit,
    checkedAt: new Date().toISOString(),
  };
  // 보기 전용 방문자 등 DB 쓰기가 막힌 경우에도 확인 결과는 그대로 돌려준다.
  await saveSetting(
    ctx,
    "version_check_cache",
    JSON.stringify({ checkedAtMs: Date.now(), core }),
  ).catch(() => undefined);
  return core;
}

async function fetchLatestCommit(): Promise<VersionCheckCore["latestCommit"]> {
  const res = await fetch(`https://github.com/${GITHUB_REPO}/commits/main.atom?t=${Date.now()}`, {
    headers: FETCH_HEADERS,
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) return null;
  const xml = await res.text();
  const entry = xml.match(/<entry>([\s\S]*?)<\/entry>/)?.[1];
  if (!entry) return null;
  const sha = entry.match(/Grit::Commit\/([0-9a-f]{40})/)?.[1];
  if (!sha) return null;
  const message = decodeEntities(entry.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  const date = entry.match(/<updated>([^<]+)<\/updated>/)?.[1] ?? "";
  return { sha, message, date, url: `https://github.com/${GITHUB_REPO}/commit/${sha}` };
}

async function isSyncRequested(ctx: Ctx, latestSha: string | null): Promise<boolean> {
  if (!latestSha) return false;
  const raw = await readSetting(ctx, "version_sync_request").catch(() => null);
  if (!raw) return false;
  try {
    const parsed = JSON.parse(raw) as { sha?: string; requestedAtMs?: number };
    return (
      parsed.sha === latestSha &&
      typeof parsed.requestedAtMs === "number" &&
      Date.now() - parsed.requestedAtMs < SYNC_REQUEST_TTL_MS
    );
  } catch {
    return false;
  }
}

async function readSetting(ctx: Ctx, key: string): Promise<string | null> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.settings)
    .where(eq(schema.settings.key, key))
    .limit(1);
  return rows[0]?.value ?? null;
}

async function saveSetting(ctx: Ctx, key: string, value: string): Promise<void> {
  const db = ctx.db<typeof schema>();
  await db
    .insert(schema.settings)
    .values({ key, value })
    .onConflictDoUpdate({ target: schema.settings.key, set: { value } });
}

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function todayISO(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

// 상태에 맞게 현재 쪽수를 다듬는다: 다 읽음=전체 쪽수, 읽고 싶음=0, 읽는 중=전체 이내.
function clampCurrentPage(
  status: "done" | "reading" | "want",
  currentPage: number,
  pages: number | null,
): number {
  if (status === "want") return 0;
  if (status === "done") return pages ?? Math.max(0, currentPage);
  const value = Math.max(0, currentPage);
  return pages ? Math.min(value, pages) : value;
}

// 제목 글자로 한글책/영어책을 추정한다. 사용자가 확인 화면에서 바꿀 수 있다.
export function detectLanguage(title: string): Language {
  const hangul = (title.match(/[가-힣]/g) ?? []).length;
  const latin = (title.match(/[A-Za-z]/g) ?? []).length;
  if (hangul === 0 && latin > 0) return "en";
  return "ko";
}

function resolveLanguage(stored: string, title: string): Language {
  return stored === "ko" || stored === "en" || stored === "other"
    ? stored
    : detectLanguage(title);
}

// 알라딘 genre("프랑스소설, 서양고전문학, …")·OpenLibrary subjects를 앱 분야로 맞춘다.
// 앞쪽 토큰이 더 구체적이라 토큰 순서대로 검사한다.
const CATEGORY_RULES: [string, string[]][] = [
  ["만화", ["만화", "그래픽노블", "comic", "graphic novel", "manga"]],
  ["수학", ["수학", "mathematics", "math"]],
  ["과학", ["과학", "물리", "화학", "생물", "우주", "천문", "자연", "science", "physics", "chemistry", "biology"]],
  ["역사·사회", ["역사", "한국사", "세계사", "사회", "경제", "정치", "지리", "history", "social", "economics"]],
  ["영어", ["영어", "english"]],
  ["국어", ["국어", "논술", "한자", "어휘", "korean"]],
  ["이야기·문학", ["소설", "문학", "동화", "그림책", "이야기", "픽션", "동시", "시집", "고전", "fiction", "novel", "stories", "picture book", "poetry"]],
  ["위인·인물", ["위인", "인물", "전기", "자서전", "biography"]],
  ["예술", ["예술", "음악", "미술", "art", "music"]],
  ["학습", ["학습", "문제집", "참고서", "교재", "시험", "수능", "내신", "textbook", "study"]],
];

export function mapCategory(raw: string): string {
  const tokens = raw
    .split(/[,>/]/)
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
  for (const token of tokens) {
    for (const [category, keywords] of CATEGORY_RULES) {
      if (keywords.some((k) => token.includes(k))) return category;
    }
  }
  return "";
}

// 처음 한 번만, 대화에서 확인된 프로필(성우·연아·수영·명석)을 만든다.
// 이후에는 사용자가 지워도 다시 만들지 않는다(settings 플래그).
async function seedChildrenOnce(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.settings)
    .where(eq(schema.settings.key, "seeded_children"))
    .limit(1);
  if (!rows[0]) {
    await db.batch([
      db.insert(schema.children).values([
        { name: "성우", color: CHILD_COLORS[0] ?? "#a44a3f" },
        { name: "연아", color: CHILD_COLORS[1] ?? "#3e6b5a" },
        { name: "수영", color: CHILD_COLORS[2] ?? "#b08d3e" },
        { name: "명석", color: CHILD_COLORS[3] ?? "#46586e" },
      ]),
      db.insert(schema.settings).values([
        { key: "seeded_children", value: "1" },
        { key: "seeded_suyeong", value: "1" },
        { key: "seeded_myeongseok", value: "1" },
      ]),
    ]);
    return;
  }
  // 이미 프로필이 있는 기존 데이터에는 뒤늦게 확인된 프로필(수영·명석)만
  // 한 번씩 추가한다. 명석은 2026-12-31에 사라졌다는 신고로 복원한다.
  await ensureProfileOnce(ctx, "수영", CHILD_COLORS[2] ?? "#b08d3e", "seeded_suyeong");
  await ensureProfileOnce(ctx, "명석", CHILD_COLORS[3] ?? "#46586e", "seeded_myeongseok");
}

async function ensureProfileOnce(ctx: Ctx, name: string, color: string, flagKey: string) {
  const db = ctx.db<typeof schema>();
  const flag = await db
    .select()
    .from(schema.settings)
    .where(eq(schema.settings.key, flagKey))
    .limit(1);
  if (flag[0]) return;
  const existing = await db
    .select()
    .from(schema.children)
    .where(eq(schema.children.name, name))
    .limit(1);
  if (existing[0]) {
    await db.insert(schema.settings).values({ key: flagKey, value: "1" });
    return;
  }
  await db.batch([
    db.insert(schema.children).values({ name, color }),
    db.insert(schema.settings).values({ key: flagKey, value: "1" }),
  ]);
}

// ISBN-13(978/979) 또는 ISBN-10을 받아 ISBN-13 문자열로 정규화한다.
export function normalizeIsbn(raw: string): string | null {
  const digits = raw.replace(/[^0-9Xx]/g, "").toUpperCase();
  if (/^97[89]\d{10}$/.test(digits)) {
    return isValidIsbn13(digits) ? digits : null;
  }
  if (/^\d{9}[\dX]$/.test(digits)) {
    const core = `978${digits.slice(0, 9)}`;
    return core + isbn13CheckDigit(core);
  }
  return null;
}

function isValidIsbn13(isbn: string): boolean {
  return isbn13CheckDigit(isbn.slice(0, 12)) === isbn[12];
}

function isbn13CheckDigit(first12: string): string {
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    sum += Number(first12[i] ?? 0) * (i % 2 === 0 ? 1 : 3);
  }
  return String((10 - (sum % 10)) % 10);
}

const FETCH_HEADERS = {
  // 모바일 UA면 모바일 상품 페이지로 리다이렉트되어 ISBN 표기 형식이 달라진다.
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
  "Accept-Language": "ko-KR,ko;q=0.9",
};

async function lookupAladin(ctx: Ctx, isbn: string): Promise<BookDraft | null> {
  const res = await fetch(`https://www.aladin.co.kr/shop/wproduct.aspx?ISBN=${isbn}`, {
    headers: FETCH_HEADERS,
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) return null;
  const html = await res.text();

  // 없는 ISBN이면 엉뚱한 상품이 나오므로, 본문의 ISBN 표기가 일치할 때만 채택한다.
  const isbnMatch = html.match(/ISBN\s*:\s*(97[89]\d{10})/);
  if (!isbnMatch || isbnMatch[1] !== isbn) return null;

  const ogTitle = metaContent(html, "og:title");
  if (!ogTitle) return null;
  const sep = ogTitle.lastIndexOf(" | ");
  const title = (sep >= 0 ? ogTitle.slice(0, sep) : ogTitle).trim();
  const author = sep >= 0 ? ogTitle.slice(sep + 3).trim() : "";
  if (!title) return null;

  const description = (metaContent(html, "og:description") ?? "").slice(0, 2000);
  const coverImage = metaContent(html, "og:image");

  // 기본정보 영역(ISBN 표기 주변)에서 쪽수를 찾는다.
  let pages: number | null = null;
  const isbnIndex = html.indexOf(isbnMatch[0]);
  const around = html.slice(Math.max(0, isbnIndex - 2000), isbnIndex + 500);
  const pagesMatch = around.match(/([\d,]+)\s*쪽/);
  if (pagesMatch?.[1]) {
    const parsed = Number(pagesMatch[1].replace(/,/g, ""));
    if (parsed > 0) pages = parsed;
  }

  const publisherMatch = html.match(/PublisherSearch=[^"]*"[^>]*>([^<]+)</);
  const publisher = publisherMatch?.[1] ? decodeEntities(publisherMatch[1]).trim() : "";

  // JSON-LD Book의 genre("청소년 수학, 과학, …")로 분야를 추정한다.
  const genreMatch = html.match(/"genre"\s*:\s*"([^"]*)"/);
  const category = genreMatch?.[1] ? mapCategory(decodeEntities(genreMatch[1])) : "";

  const cover = coverImage ? await storeCover(ctx, isbn, coverImage, "aladin") : null;
  return {
    isbn,
    title,
    author,
    publisher,
    pages,
    description,
    language: detectLanguage(title),
    category,
    coverBlobKey: cover?.key ?? null,
    coverUrl: cover?.url ?? null,
  };
}

async function lookupOpenLibrary(ctx: Ctx, isbn: string): Promise<BookDraft | null> {
  const res = await fetch(
    `https://openlibrary.org/api/books?bibkeys=ISBN:${isbn}&jscmd=data&format=json`,
    { headers: FETCH_HEADERS, signal: AbortSignal.timeout(12000) },
  );
  if (!res.ok) return null;
  const data = (await res.json()) as Record<
    string,
    {
      title?: string;
      authors?: { name?: string }[];
      publishers?: { name?: string }[];
      number_of_pages?: number;
      subjects?: { name?: string }[];
      cover?: { large?: string; medium?: string; small?: string };
    }
  >;
  const entry = data[`ISBN:${isbn}`];
  if (!entry?.title) return null;
  const coverUrl = entry.cover?.large ?? entry.cover?.medium ?? entry.cover?.small;
  const cover = coverUrl ? await storeCover(ctx, isbn, coverUrl, "openlibrary") : null;
  return {
    isbn,
    title: entry.title,
    author: (entry.authors ?? []).map((a) => a.name ?? "").filter(Boolean).join(", "),
    publisher: entry.publishers?.[0]?.name ?? "",
    pages: entry.number_of_pages && entry.number_of_pages > 0 ? entry.number_of_pages : null,
    description: "",
    language: detectLanguage(entry.title),
    category: mapCategory((entry.subjects ?? []).map((s) => s.name ?? "").join(", ")),
    coverBlobKey: cover?.key ?? null,
    coverUrl: cover?.url ?? null,
  };
}


// 여러 출처의 초안을 합쳐 빈칸(저자·출판사·쪽수·소개·분야·표지)을 채운다.
// 신뢰할 수 없는 출처(네이버)는 제목이 같을 때만 채우기에 쓴다.
function mergeDrafts(
  primary: BookDraft,
  others: { draft: BookDraft; trusted: boolean }[],
): BookDraft {
  const merged = { ...primary };
  const normalize = (t: string) => t.toLowerCase().replace(/[^0-9a-z가-힣]/g, "");
  for (const { draft, trusted } of others) {
    if (!trusted && normalize(draft.title) !== normalize(primary.title)) continue;
    if (!merged.author && draft.author) merged.author = draft.author;
    if (!merged.publisher && draft.publisher) merged.publisher = draft.publisher;
    if (!merged.pages && draft.pages) merged.pages = draft.pages;
    if (!merged.description && draft.description) merged.description = draft.description;
    if (!merged.category && draft.category) merged.category = draft.category;
    if (!merged.coverBlobKey && draft.coverBlobKey) {
      merged.coverBlobKey = draft.coverBlobKey;
      merged.coverUrl = draft.coverUrl;
    }
  }
  return merged;
}

// 교보문고 통합검색(ISBN 검색). 결과 항목의 data-bid가 ISBN과 정확히 같을 때만 채택한다.
async function lookupKyobo(ctx: Ctx, isbn: string): Promise<BookDraft | null> {
  const res = await fetch(`https://search.kyobobook.co.kr/search?keyword=${isbn}`, {
    headers: FETCH_HEADERS,
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) return null;
  const html = await res.text();
  const marker = `data-bid="${isbn}"`;
  const start = html.indexOf(marker);
  if (start < 0) return null;
  const segment = html.slice(start, start + 16000);

  const titleMatch = segment.match(/data-name="([^"]*)"/);
  const title = titleMatch?.[1] ? decodeEntities(titleMatch[1]).trim() : "";
  if (!title) return null;

  const publishIndex = segment.indexOf("prod_publish");
  const authorArea = publishIndex > 0 ? segment.slice(0, publishIndex) : segment;
  const authorPairs = [
    ...authorArea.matchAll(
      /class="author[^"]*">([^<]+)<\/a>[\s\S]{0,600}?<span class="type">([^<]+)<\/span>/g,
    ),
  ].map((m) => ({ name: decodeEntities(m[1] ?? "").trim(), role: (m[2] ?? "").trim() }));
  const writers = authorPairs.filter((a) => a.role.includes("저자"));
  const authorNames = [...new Set((writers.length > 0 ? writers : authorPairs.slice(0, 1)).map((a) => a.name).filter(Boolean))];
  const author = authorNames.join(", ");

  const publisherMatch = segment.match(/prod_publish[\s\S]{0,800}?class="text"[^>]*>([^<]+)<\/a>/);
  const publisher = publisherMatch?.[1] ? decodeEntities(publisherMatch[1]).trim() : "";

  // 표지 주소 패턴은 실제 응답(200, image/jpeg)으로 확인했다. 없으면 표지 없이 진행한다.
  const cover = await storeCover(
    ctx,
    isbn,
    `https://contents.kyobobook.co.kr/sih/fit-in/458x0/pdt/${isbn}.jpg`,
    "kyobo",
  );
  return {
    isbn,
    title,
    author,
    publisher,
    pages: null,
    description: "",
    language: detectLanguage(title),
    category: "",
    coverBlobKey: cover?.key ?? null,
    coverUrl: cover?.url ?? null,
  };
}

// Google Books 상품 페이지. 서지정보 표의 ISBN 칸에 조회한 ISBN이 있을 때만 채택한다.
async function lookupGoogleBooks(ctx: Ctx, isbn: string): Promise<BookDraft | null> {
  const res = await fetch(`https://books.google.com/books?vid=ISBN${isbn}`, {
    headers: FETCH_HEADERS,
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) return null;
  const html = await res.text();
  const title = metaContent(html, "og:title");
  if (!title) return null;

  const text = html.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");
  const biblio = (label: string) => {
    const m = text.match(new RegExp(`\\|${label}\\|([^|]{0,120})`));
    return m?.[1] ? decodeEntities(m[1]).trim() : "";
  };
  if (!biblio("ISBN").includes(isbn)) return null;

  let author = biblio("Author");
  if (!author) {
    // 서지정보에 저자가 없으면 <title>제목 - 저자 - Google Books</title>에서 가져온다.
    const titleTag = html.match(/<title>([^<]+)<\/title>/i)?.[1] ?? "";
    const parts = decodeEntities(titleTag).split(" - ");
    if (parts.length >= 3) author = (parts[1] ?? "").trim();
    if (author === title) author = "";
  }
  const publisher = biblio("Publisher").replace(/,\s*\d{4}$/, "").trim();
  const lengthMatch = biblio("Length").match(/([\d,]+)\s*pages/);
  const pages = lengthMatch?.[1] ? Number(lengthMatch[1].replace(/,/g, "")) || null : null;
  const description = (metaContent(html, "description") ?? "").slice(0, 2000);
  const coverImage = metaContent(html, "og:image");
  const cover = coverImage ? await storeCover(ctx, isbn, coverImage, "googlebooks") : null;
  return {
    isbn,
    title,
    author,
    publisher,
    pages,
    description,
    language: detectLanguage(title),
    category: mapCategory(biblio("Subjects")),
    coverBlobKey: cover?.key ?? null,
    coverUrl: cover?.url ?? null,
  };
}

// 네이버 도서 검색 첫 결과. ISBN 정확 일치를 확인할 수 없어 마지막 수단으로만 쓴다.
async function lookupNaver(ctx: Ctx, isbn: string): Promise<BookDraft | null> {
  const res = await fetch(
    `https://search.shopping.naver.com/book/search?bookTabType=ALL&query=${isbn}`,
    { headers: FETCH_HEADERS, signal: AbortSignal.timeout(10000) },
  );
  if (!res.ok) return null;
  const html = await res.text();
  const imgMatch = html.match(
    /<img src="(https:\/\/shopping-phinf[^"]+)" alt="([^"]*)"/,
  );
  if (!imgMatch?.[1] || !imgMatch[2]) return null;
  const title = decodeEntities(imgMatch[2]).trim();
  if (!title) return null;
  const segment = html.slice(imgMatch.index ?? 0, (imgMatch.index ?? 0) + 4000);
  const defineValue = (label: string) => {
    const m = segment.match(new RegExp(`>${label}<\\/span><span[^>]*>([^<]+)<\\/span>`));
    return m?.[1] ? decodeEntities(m[1]).trim() : "";
  };
  const cover = await storeCover(ctx, isbn, decodeEntities(imgMatch[1]), "naver");
  return {
    isbn,
    title,
    author: defineValue("저자"),
    publisher: defineValue("출판"),
    pages: null,
    description: "",
    language: detectLanguage(title),
    category: "",
    coverBlobKey: cover?.key ?? null,
    coverUrl: cover?.url ?? null,
  };
}

// 표지 바이트를 내려받아 blob으로 소유한다. 실패하면 표지 없이 진행한다.
async function storeCover(
  ctx: Ctx,
  isbn: string,
  imageUrl: string,
  source: string,
): Promise<{ key: string; url: string } | null> {
  try {
    const res = await fetch(imageUrl, {
      headers: FETCH_HEADERS,
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return null;
    const contentType = res.headers.get("content-type") ?? "";
    if (!contentType.startsWith("image/")) return null;
    const bytes = await res.arrayBuffer();
    if (bytes.byteLength < 1024 || bytes.byteLength > 5_000_000) return null;
    const ext = contentType.includes("png") ? "png" : contentType.includes("webp") ? "webp" : "jpg";
    const key = `covers/${isbn}-${source}.${ext}`;
    await ctx.blobs.put(key, bytes, { contentType });
    return { key, url: await ctx.blobs.getUrl(key) };
  } catch {
    return null;
  }
}

function metaContent(html: string, property: string): string | null {
  const patterns = [
    new RegExp(`<meta[^>]+property=["']${property}["'][^>]+content=["']([^"']*)["']`, "i"),
    new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+property=["']${property}["']`, "i"),
    new RegExp(`<meta[^>]+name=["']${property}["'][^>]+content=["']([^"']*)["']`, "i"),
    new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+name=["']${property}["']`, "i"),
  ];
  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match?.[1]) return decodeEntities(match[1]).trim();
  }
  return null;
}

function decodeEntities(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}
