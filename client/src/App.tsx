import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import {
  Archive,
  BarChart3,
  BookCopy,
  BookMarked,
  BookOpen,
  Bookmark,
  Calculator,
  CalendarDays,
  Check,
  ChevronLeft,
  Compass,
  Crown,
  Feather,
  Flame,
  FlaskConical,
  Gem,
  Globe,
  KeyRound,
  Lamp,
  Landmark,
  Languages,
  Library,
  Lock,
  Medal,
  Palette,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  ScanBarcode,
  ScrollText,
  Search,
  Settings2,
  Star,
  Telescope,
  Timer,
  Trash2,
  Trophy,
  X,
  type LucideIcon,
} from "lucide-react";
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import { BookPile } from "./BookPile";
import { Confetti } from "./Confetti";
import { Leaderboard } from "./Leaderboard";
import { platform } from "./platform";
import { ReadingNow } from "./ReadingNow";
import { ReadingTimer, formatDuration, type ReadingSession } from "./ReadingTimer";
import { Scanner } from "./Scanner";

const FIELDS = actionFields<typeof Actions>();

type State = ApiResponse<typeof api, "getState">;
type Child = State["children"][number];
type RecordItem = State["records"][number];
type Status = RecordItem["status"];
type Lookup = ApiResponse<typeof api, "lookupIsbn">;
type VersionCheck = ApiResponse<typeof api, "checkLatestVersion">;

const STATUS_LABEL: Record<Status, string> = {
  done: "다 읽었어요",
  reading: "읽는 중",
  want: "읽고 싶어요",
};
type Language = RecordItem["book"]["language"];
const SOURCE_LABEL: Record<Lookup["source"], string> = {
  saved: "책장에 이미 있는 책 정보예요",
  aladin: "알라딘에서 찾았어요",
  kyobo: "교보문고에서 찾았어요",
  naver: "네이버 도서에서 찾았어요",
  googlebooks: "Google Books에서 찾았어요",
  openlibrary: "OpenLibrary에서 찾았어요",
  nlk: "국립중앙도서관에서 찾았어요",
  none: "",
};
const LANGUAGE_LABEL: Record<Language, string> = {
  ko: "한글책",
  en: "영어책",
  other: "기타 언어",
};
const CATEGORIES = [
  "이야기·문학",
  "만화",
  "과학",
  "수학",
  "역사·사회",
  "영어",
  "국어",
  "위인·인물",
  "예술",
  "학습",
  "기타",
];

function categoryLabel(category: string): string {
  return category || "미분류";
}

function progressPercent(record: RecordItem): number | null {
  const pages = record.book.pages;
  if (!pages || pages <= 0) return null;
  return Math.min(100, Math.round((record.currentPage / pages) * 100));
}
const CHILD_COLORS = ["#a44a3f", "#3e6b5a", "#b08d3e", "#46586e", "#6e4a5e", "#7a5a34"];
const COVER_FALLBACK = ["#33523f", "#6e2b25", "#2c3e50", "#5b3a5e", "#7a4a21", "#274156"];
// 예전 밝은 색으로 저장된 아이 색은 앤틱 톤으로 바꿔 보여준다(저장값은 그대로 둔다).
const LEGACY_CHILD_COLORS: Record<string, string> = {
  "#ff6b57": "#a44a3f",
  "#2a9d8f": "#3e6b5a",
  "#ffb703": "#b08d3e",
  "#4361ee": "#46586e",
  "#9b5de5": "#6e4a5e",
  "#ef476f": "#8a4a56",
};
function displayColor(color: string): string {
  return LEGACY_CHILD_COLORS[color.toLowerCase()] ?? color;
}

/** 지금까지 읽은 쪽수. 다 읽은 책은 전체 쪽수로 센다. */
function readPagesOf(record: RecordItem): number {
  return record.status === "done" ? (record.book.pages ?? record.currentPage) : record.currentPage;
}

function todayISO(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function hasBatchim(word: string): boolean {
  const last = word.charCodeAt(word.length - 1);
  return last >= 0xac00 && last <= 0xd7a3 && (last - 0xac00) % 28 !== 0;
}

function formatDate(iso: string): string {
  const [y = "", m = "", d = ""] = iso.split("-");
  return `${y}.${Number(m)}.${Number(d)}`;
}

function coverColor(title: string): string {
  let hash = 0;
  for (const ch of title) hash = (hash * 31 + ch.codePointAt(0)!) % 997;
  return COVER_FALLBACK[hash % COVER_FALLBACK.length] ?? "#33523f";
}

export function App() {
  const queryClient = useQueryClient();
  const state = useQuery({ queryKey: ["state"], queryFn: () => api.getState({}) });
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["state"] });

  const [tab, setTab] = useState<"shelf" | "badges" | "stats">("shelf");
  const [pickedChild, setPickedChild] = useState<number | null>(null);
  const [statusFilter, setStatusFilter] = useState<Status | "all">("all");
  const [languageFilter, setLanguageFilter] = useState<Language | "all">("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannerRun, setScannerRun] = useState(0);
  const [lookupResult, setLookupResult] = useState<Lookup | null>(null);
  const [selectedRecordId, setSelectedRecordId] = useState<number | null>(null);
  const [childManagerOpen, setChildManagerOpen] = useState(false);
  const [toast, setToast] = useState("");
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const showToast = useCallback((message: string) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 2600);
  }, []);

  const lookup = useMutation({
    mutationFn: (isbn: string) => api.lookupIsbn({ isbn }),
    onSuccess: (result) => {
      setScannerOpen(false);
      setLookupResult(result);
    },
    onError: () => {
      showToast("책 정보를 가져오지 못했어요. 다시 시도해 주세요.");
      // 스캐너는 한 번 읽으면 멈추므로 새로 시작해야 다시 찍을 수 있다.
      setScannerRun((n) => n + 1);
    },
  });

  const handleDetected = useCallback(
    (isbn: string) => {
      if (!lookup.isPending) lookup.mutate(isbn);
    },
    [lookup],
  );

  // 앱을 열 때마다 GitHub에 새 버전이 있는지 확인한다.
  const version = useQuery({
    queryKey: ["version-check"],
    queryFn: () => api.checkLatestVersion({}),
    enabled: !platform.updatesItself,
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: true,
    retry: false,
  });
  const syncLatest = useMutation({
    mutationFn: () => api.requestLatestSync({}),
    onSuccess: (result) => {
      showToast(result.message);
      queryClient.invalidateQueries({ queryKey: ["version-check"] });
    },
    onError: (error) => showToast(error.message),
  });
  const recheckVersion = useMutation({
    mutationFn: () => api.checkLatestVersion({ force: true }),
    onSuccess: (result) => {
      queryClient.setQueryData(["version-check"], result);
      showToast(
        result.status === "update-available"
          ? "새 버전이 있어요."
          : result.status === "up-to-date"
            ? "최신 버전이에요."
            : "버전을 확인하지 못했어요.",
      );
    },
    onError: () => showToast("버전을 확인하지 못했어요."),
  });

  const children = state.data?.children ?? [];
  const records = state.data?.records ?? [];
  const sessions = state.data?.sessions ?? [];
  const hyperlapses = state.data?.hyperlapses ?? [];
  // '모두' 없이 항상 한 사람씩 본다. 고른 사람이 없거나 지워졌으면 첫 사람으로.
  const selectedChild: number | "all" =
    pickedChild !== null && children.some((c) => c.id === pickedChild)
      ? pickedChild
      : (children[0]?.id ?? "all");
  const childById = useMemo(() => new Map(children.map((c) => [c.id, c])), [children]);

  const mineCount = records.filter((r) => selectedChild === "all" || r.childId === selectedChild).length;
  const visibleRecords = records.filter((r) => {
    if (selectedChild !== "all" && r.childId !== selectedChild) return false;
    if (statusFilter !== "all" && r.status !== statusFilter) return false;
    if (languageFilter !== "all" && r.book.language !== languageFilter) return false;
    if (categoryFilter !== "all" && categoryLabel(r.book.category) !== categoryFilter)
      return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      const hay =
        `${r.book.title} ${r.book.author} ${r.book.publisher} ${categoryLabel(r.book.category)} ${LANGUAGE_LABEL[r.book.language]}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  // 분야 필터 칩: 지금 보이는 아이 범위에서 실제로 있는 분야만, 많은 순으로.
  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of records) {
      if (selectedChild !== "all" && r.childId !== selectedChild) continue;
      const label = categoryLabel(r.book.category);
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [records, selectedChild]);

  // 기록이 바뀌어 새 배지가 생기면 축하한다. 사람을 바꿨을 때는 축하하지 않는다.
  const [newBadge, setNewBadge] = useState<BadgeDef | null>(null);
  const earnedRef = useRef<{ child: number | "all"; ids: Set<string> } | null>(null);
  const loaded = Boolean(state.data);
  useEffect(() => {
    if (!loaded) return;
    const earned = readingBadges(records.filter((r) => r.childId === selectedChild)).filter(
      (b) => b.current >= b.target,
    );
    const before = earnedRef.current;
    earnedRef.current = { child: selectedChild, ids: new Set(earned.map((b) => b.id)) };
    if (before?.child !== selectedChild) return;
    const fresh = earned.filter((b) => !before.ids.has(b.id)).at(-1);
    if (!fresh) return;
    // 책이 쌓이는 모습을 먼저 보여준 뒤에 띄운다.
    const timer = setTimeout(() => setNewBadge(fresh), 1500);
    return () => clearTimeout(timer);
  }, [records, selectedChild, loaded]);

  const selectedRecord = records.find((r) => r.id === selectedRecordId) ?? null;
  const defaultChildId =
    selectedChild !== "all" ? selectedChild : (children[0]?.id ?? null);

  return (
    <div className="min-h-dvh-safe bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--deep)" />

      {/* 상단: 아이 선택 + 이번 달 요약 + 스캔 버튼 */}
      <header className="wood-panel px-4 pb-4 pt-3 text-[var(--on-deep)]">
        <div className="relative mx-auto max-w-3xl">
          <div className="mb-1 flex items-center gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[var(--brass)]/70 bg-black/25 text-[var(--brass-bright)]">
              <BookOpen size={22} />
            </span>
            <div className="min-w-0">
              <p className="font-display text-3xl leading-none tracking-wide">페이지로그</p>
              <p className="mt-1.5 truncate text-xs tracking-[0.18em] text-[#f3e7cf]/65">
                {children.length > 0
                  ? `${children.map((c) => c.name).join(" · ")}의 서재`
                  : "우리 집 서재"}
              </p>
            </div>
            <button
              type="button"
              aria-label="아이 관리"
              onClick={() => setChildManagerOpen(true)}
              className="ml-auto flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/25 bg-white/5 text-[#f3e7cf]/85"
            >
              <Settings2 size={19} />
            </button>
          </div>
          <div className="brass-rule my-3" aria-hidden />

          <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="사람 선택">
            {children.map((child) => (
              <ChildPill
                key={child.id}
                label={child.name}
                color={displayColor(child.color)}
                active={selectedChild === child.id}
                timing={sessions.some((s) => s.childId === child.id && s.running)}
                onClick={() => setPickedChild(child.id)}
              />
            ))}
          </div>

          <MonthSummary records={records} selectedChild={selectedChild} children={children} />

          <button
            type="button"
            onClick={() => setScannerOpen(true)}
            className="mt-3 flex w-full items-center justify-center gap-3 rounded-xl border border-[#dcbc6a]/60 bg-[linear-gradient(180deg,#c9a44e,#a87f34)] px-6 py-3 font-display text-xl tracking-wide text-[#2a1a10] shadow-[0_6px_16px_rgba(0,0,0,0.35)] active:scale-[0.99]"
          >
            <ScanBarcode size={26} />
            바코드 찍고 책장에 꽂기
          </button>
          <p className="mt-1.5 text-center text-sm text-[#f3e7cf]/65">
            책 뒷면 바코드를 찍으면 정보를 찾아 책장에 꽂아 드려요
          </p>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 pb-safe-offset-32">
        <VersionBanner
          version={version.data ?? null}
          syncPending={syncLatest.isPending}
          onSync={() => syncLatest.mutate()}
        />

        {/* 책장 / 통계 탭 + 최신 버전 상태 */}
        <div className="mt-1 flex items-center border-b-2 border-[var(--border)]">
          <div className="grid flex-1 grid-cols-3" role="tablist" aria-label="보기 선택">
            <TabButton
              active={tab === "shelf"}
              onClick={() => setTab("shelf")}
              icon={<Library size={18} />}
              label="책장"
            />
            <TabButton
              active={tab === "badges"}
              onClick={() => setTab("badges")}
              icon={<Medal size={18} />}
              label="독서 배지"
            />
            <TabButton
              active={tab === "stats"}
              onClick={() => setTab("stats")}
              icon={<BarChart3 size={18} />}
              label="독서 통계"
            />
          </div>
          {!platform.updatesItself && version.data?.status !== "update-available" && (
            <div className="flex shrink-0 items-center gap-1 pl-1 text-xs text-[var(--dim)]">
              <span className="whitespace-nowrap">
                {version.isPending || recheckVersion.isPending
                  ? "확인 중…"
                  : version.data?.status === "up-to-date"
                    ? "최신 버전이에요"
                    : "확인 못 했어요"}
              </span>
              <button
                type="button"
                aria-label="새 버전 확인"
                onClick={() => recheckVersion.mutate()}
                disabled={version.isPending || recheckVersion.isPending}
                className="flex h-7 w-7 min-h-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] disabled:opacity-50"
              >
                <RefreshCw
                  size={13}
                  className={
                    version.isPending || recheckVersion.isPending ? "animate-spin" : undefined
                  }
                />
              </button>
            </div>
          )}
        </div>

        {state.isPending && <p className="py-16 text-center text-[var(--dim)]">책장을 여는 중이에요…</p>}
        {state.error && (
          <div className="py-16 text-center">
            <p className="text-[var(--dim)]">기록을 불러오지 못했어요.</p>
            <button
              type="button"
              onClick={() => state.refetch()}
              className="mt-3 rounded-full bg-[var(--accent)] px-5 py-2 font-medium text-[var(--on-accent)]"
            >
              다시 불러오기
            </button>
          </div>
        )}

        {state.data && tab === "shelf" && (
          <>
            {selectedChild !== "all" && childById.get(selectedChild) && (
              <ReadingTimer
                childId={selectedChild}
                color={displayColor(childById.get(selectedChild)!.color)}
                sessions={sessions}
                hyperlapses={hyperlapses}
                onChanged={(message) => {
                  showToast(message);
                  queryClient.invalidateQueries({ queryKey: ["state"] });
                }}
              />
            )}
            <Leaderboard
              readers={children.map((c) => ({ id: c.id, name: c.name, color: displayColor(c.color) }))}
              books={records
                .filter((r) => r.status !== "want")
                .map((r) => ({
                  childId: r.childId,
                  readDate: r.readDate,
                  pages: readPagesOf(r),
                  done: r.status === "done",
                }))}
              month={todayISO().slice(0, 7)}
              selected={selectedChild}
              onSelect={setPickedChild}
            />
            <ReadingNow
              books={records
                .filter((r) => r.childId === selectedChild && r.status === "reading")
                .map((r) => ({ id: r.id, title: r.book.title, currentPage: r.currentPage, pages: r.book.pages }))}
              color={displayColor(children.find((c) => c.id === selectedChild)?.color ?? "#3e6b5a")}
              onOpen={setSelectedRecordId}
              onSaved={(message) => {
                showToast(message);
                queryClient.invalidateQueries({ queryKey: ["state"] });
              }}
            />
            <BookPile
              key={selectedChild}
              books={records
                .filter((r) => r.childId === selectedChild && r.status !== "want")
                .map((r) => ({
                  id: r.id,
                  title: r.book.title,
                  color: coverColor(r.book.title),
                  readPages: readPagesOf(r),
                  reading: r.status === "reading",
                }))}
              onOpen={setSelectedRecordId}
            />
            {mineCount > 0 && (
            <>
            <div className="mt-3 flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-1 shadow-sm">
              <Search size={18} className="shrink-0 text-[var(--dim)]" />
              <input
                aria-label="책 제목·저자 검색"
                placeholder="제목이나 저자로 찾기"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="min-w-0 flex-1 bg-transparent py-2 outline-none placeholder:text-[var(--dim)]"
              />
              {search && (
                <button type="button" aria-label="검색 지우기" onClick={() => setSearch("")} className="shrink-0 text-[var(--dim)]">
                  <X size={18} />
                </button>
              )}
            </div>

            <div className="mt-2 flex flex-wrap gap-2" aria-label="상태 필터">
              {(["all", "done", "reading", "want"] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={statusFilter === s}
                  onClick={() => setStatusFilter(s)}
                  className={`rounded-full px-4 py-2 text-sm font-medium ${
                    statusFilter === s
                      ? "bg-[var(--deep)] text-[var(--on-deep)]"
                      : "border border-[var(--border)] bg-[var(--surface)] text-[var(--dim)]"
                  }`}
                >
                  {s === "all" ? "전체" : STATUS_LABEL[s]}
                </button>
              ))}
            </div>

            <div className="mt-2 flex flex-wrap gap-2" aria-label="언어 필터">
              {(["all", "ko", "en"] as const).map((lang) => (
                <button
                  key={lang}
                  type="button"
                  aria-pressed={languageFilter === lang}
                  onClick={() => setLanguageFilter(lang)}
                  className={`rounded-full px-4 py-2 text-sm font-medium ${
                    languageFilter === lang
                      ? "bg-[var(--accent)] text-[var(--on-accent)]"
                      : "border border-[var(--border)] bg-[var(--surface)] text-[var(--dim)]"
                  }`}
                >
                  {lang === "all" ? "한글·영어 전체" : LANGUAGE_LABEL[lang]}
                </button>
              ))}
              {records.some((r) => r.book.language === "other") && (
                <button
                  type="button"
                  aria-pressed={languageFilter === "other"}
                  onClick={() => setLanguageFilter("other")}
                  className={`rounded-full px-4 py-2 text-sm font-medium ${
                    languageFilter === "other"
                      ? "bg-[var(--accent)] text-[var(--on-accent)]"
                      : "border border-[var(--border)] bg-[var(--surface)] text-[var(--dim)]"
                  }`}
                >
                  {LANGUAGE_LABEL.other}
                </button>
              )}
            </div>

            {categoryCounts.length > 1 && (
              <div className="mt-2 flex flex-wrap gap-2" aria-label="분야 필터">
                <button
                  type="button"
                  aria-pressed={categoryFilter === "all"}
                  onClick={() => setCategoryFilter("all")}
                  className={`rounded-full px-3.5 py-1.5 text-sm font-medium ${
                    categoryFilter === "all"
                      ? "bg-[var(--deep)] text-[var(--on-deep)]"
                      : "border border-[var(--border)] bg-[var(--surface)] text-[var(--dim)]"
                  }`}
                >
                  모든 분야
                </button>
                {categoryCounts.map(([label, count]) => (
                  <button
                    key={label}
                    type="button"
                    aria-pressed={categoryFilter === label}
                    onClick={() => setCategoryFilter(categoryFilter === label ? "all" : label)}
                    className={`rounded-full px-3.5 py-1.5 text-sm font-medium ${
                      categoryFilter === label
                        ? "bg-[var(--deep)] text-[var(--on-deep)]"
                        : "border border-[var(--border)] bg-[var(--surface)] text-[var(--dim)]"
                    }`}
                  >
                    {label} {count}
                  </button>
                ))}
              </div>
            )}

            {visibleRecords.length === 0 ? (
              <EmptyShelf
                hasAny={records.length > 0}
                onScan={() => setScannerOpen(true)}
              />
            ) : (
              <div className="wood-panel mt-5 rounded-2xl px-3 pb-3 pt-5 shadow-[inset_0_0_40px_rgba(0,0,0,0.35)]">
                <ul className="grid grid-cols-3 gap-x-3 gap-y-6 sm:grid-cols-4">
                  {visibleRecords.map((record) => (
                    <li key={record.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedRecordId(record.id)}
                        aria-label={`${record.book.title} 기록 보기`}
                        className="block w-full text-left"
                      >
                        <Cover record={record} child={childById.get(record.childId)} showChild={selectedChild === "all"} />
                        <span className="shelf-plank -mx-1.5 block" aria-hidden />
                        <span className="mt-2.5 block px-0.5">
                          <span className="line-clamp-2 min-h-7 text-sm font-semibold leading-snug text-[#f3e7cf]">
                            {record.book.title}
                          </span>
                          <span className="mt-0.5 flex items-center gap-1 text-xs text-[#f3e7cf]/60">
                            {formatDate(record.readDate)}
                            {record.rating > 0 && (
                              <span className="inline-flex items-center gap-0.5 font-medium text-[var(--brass-bright)]">
                                <Star size={10} fill="currentColor" />
                                {record.rating}
                              </span>
                            )}
                          </span>
                          <span className="mt-0.5 block text-xs text-[#f3e7cf]/60">
                            {LANGUAGE_LABEL[record.book.language]} · {categoryLabel(record.book.category)}
                          </span>
                          {record.status === "reading" && (
                            <ProgressLine record={record} color={childById.get(record.childId) ? displayColor(childById.get(record.childId)!.color) : undefined} />
                          )}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            </>
            )}
          </>
        )}

        {state.data && tab === "badges" && (
          <ReadingBadges
            records={records}
            children={children}
            selectedChild={selectedChild}
            onSelectChild={(id) => {
              if (id !== "all") setPickedChild(id);
            }}
            onScan={() => setScannerOpen(true)}
          />
        )}

        {state.data && tab === "stats" && (
          <Stats
            records={records}
            sessions={sessions}
            children={children}
            selectedChild={selectedChild}
            onOpenRecord={setSelectedRecordId}
            onChanged={(message) => {
              showToast(message);
              queryClient.invalidateQueries({ queryKey: ["state"] });
            }}
          />
        )}
      </main>

      {scannerOpen && (
        <Scanner key={scannerRun} onDetected={handleDetected} onClose={() => setScannerOpen(false)} />
      )}

      {lookup.isPending && (
        <div className="fixed inset-0 z-[60] flex flex-col items-center justify-center gap-3 bg-black/60 px-6 text-center text-[#f3e7cf]">
          <BookOpen size={40} className="animate-pulse text-[var(--brass-bright)]" />
          <p className="font-display text-xl">책 정보를 찾는 중이에요…</p>
          <p className="text-sm text-[#f3e7cf]/70">
            여러 서점과 도서관에서 찾아보고 있어요
          </p>
        </div>
      )}

      {lookupResult && children.length > 0 && (
        <ConfirmSheet
          lookup={lookupResult}
          children={children}
          defaultChildId={defaultChildId ?? children[0]!.id}
          onClose={() => setLookupResult(null)}
          onSaved={() => {
            setLookupResult(null);
            invalidate();
            showToast("책장에 꽂았어요. 독서 배지 탭을 확인해 보세요");
          }}
        />
      )}

      {selectedRecord && (
        <RecordSheet
          record={selectedRecord}
          children={children}
          onClose={() => setSelectedRecordId(null)}
          onChanged={(message, close = true) => {
            if (close) setSelectedRecordId(null);
            invalidate();
            showToast(message);
          }}
        />
      )}

      {childManagerOpen && (
        <ChildManager
          children={children}
          onClose={() => setChildManagerOpen(false)}
          onChanged={() => {
            invalidate();
          }}
        />
      )}

      {newBadge && <BadgeParty badge={newBadge} onClose={() => setNewBadge(null)} />}

      {toast && (
        <div
          role="status"
          className="fixed inset-x-0 bottom-safe-offset-6 z-[70] mx-auto w-fit max-w-[90vw] rounded-lg border border-[var(--brass)]/60 bg-[var(--deep)] px-5 py-3 font-medium text-[var(--on-deep)] shadow-xl"
        >
          {toast}
        </div>
      )}
    </div>
  );
}

// 앱을 열 때 GitHub 최신 버전과 비교해, 새 버전이 있으면 업데이트 배너를 띄운다.
// 최신이거나 확인 중일 때는 탭 줄 오른쪽의 작은 상태 표시로 충분하다.
function VersionBanner({
  version,
  syncPending,
  onSync,
}: {
  version: VersionCheck | null;
  syncPending: boolean;
  onSync: () => void;
}) {
  if (version?.status === "update-available") {
    const commit = version.latestCommit;
    const commitDate = commit?.date
      ? new Date(commit.date).toLocaleString("ko-KR", {
          month: "long",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
        })
      : "";
    return (
      <section
        aria-label="새 버전 알림"
        className="mt-3 rounded-2xl border border-[var(--brass)]/70 bg-[var(--surface)] px-4 py-3 shadow-sm"
      >
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--on-accent)]">
            <RefreshCw size={18} className={syncPending ? "animate-spin" : undefined} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-display text-lg leading-snug">새 버전이 있어요</p>
            <p className="mt-0.5 text-sm leading-relaxed text-[var(--dim)]">
              {commit?.message ? `“${commit.message}”` : "다른 곳에서 고친 내용이 있어요."}
              {commitDate ? ` · ${commitDate}` : ""}
              {version.changedFiles.length > 0
                ? ` · 바뀐 파일 ${version.changedFiles.length}개`
                : ""}
            </p>
            {version.syncRequested ? (
              <p className="mt-2 text-sm font-medium text-[var(--accent)]">
                업데이트를 요청했어요. 완료되면 앱을 다시 열어 주세요.
              </p>
            ) : version.canRequestSync ? (
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={onSync}
                  disabled={syncPending}
                  className="rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-60"
                >
                  {syncPending ? "요청하는 중…" : "최신 버전으로 업데이트"}
                </button>
                {commit && (
                  <a
                    href={commit.url}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-full border border-[var(--border)] px-4 py-2 text-sm font-medium text-[var(--dim)]"
                  >
                    GitHub에서 보기
                  </a>
                )}
              </div>
            ) : (
              <p className="mt-2 text-sm text-[var(--dim)]">
                Muse에게 “업데이트 해”라고 말하면 최신 버전으로 반영해요.
              </p>
            )}
          </div>
        </div>
      </section>
    );
  }

  return null;
}

function ChildPill({
  label,
  color,
  active,
  timing = false,
  onClick,
}: {
  label: string;
  color?: string;
  active: boolean;
  timing?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`flex items-center gap-1.5 rounded-lg border px-4 py-2 font-display text-base tracking-wide ${
        active
          ? "border-[var(--brass)] bg-[var(--on-deep)] text-[#2a1a10]"
          : "border-white/25 bg-white/5 text-[#f3e7cf]/90"
      }`}
    >
      {color && (
        <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: color }} aria-hidden />
      )}
      {label}
      {timing && (
        <Timer size={15} className="animate-pulse text-[var(--brass)]" aria-label="독서 타이머 켜짐" />
      )}
    </button>
  );
}

function TabButton({
  active,
  onClick,
  icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`-mb-[2px] flex items-center justify-center gap-2 border-b-2 py-3 font-display text-lg tracking-wide ${
        active
          ? "border-[var(--brass)] text-[var(--text)]"
          : "border-transparent text-[var(--dim)]"
      }`}
    >
      {icon}
      {label}
    </button>
  );
}

function MonthSummary({
  records,
  selectedChild,
  children,
}: {
  records: RecordItem[];
  selectedChild: number | "all";
  children: Child[];
}) {
  const month = todayISO().slice(0, 7);
  const scoped = records.filter(
    (r) => r.status === "done" && (selectedChild === "all" || r.childId === selectedChild),
  );
  const thisMonth = scoped.filter((r) => r.readDate.startsWith(month));
  const monthPages = thisMonth.reduce((sum, r) => sum + (r.book.pages ?? 0), 0);
  const name =
    selectedChild === "all"
      ? "우리 아이들"
      : (children.find((c) => c.id === selectedChild)?.name ?? "");
  const monthLabel = `${Number(month.slice(5, 7))}월`;

  return (
    <div className="mt-4 flex items-end justify-between gap-4">
      <div>
        <p className="text-sm text-[#f3e7cf]/65">
          {monthLabel}, {name}
          {hasBatchim(name) ? "은" : "는"}
        </p>
        <p className="font-display text-4xl leading-tight">
          {thisMonth.length}권 <span className="text-2xl text-[#f3e7cf]/80">읽었어요</span>
        </p>
      </div>
      <div className="flex gap-5 pb-1 text-right">
        <div>
          <p className="font-display text-2xl">{scoped.length}권</p>
          <p className="text-xs text-[#f3e7cf]/65">지금까지</p>
        </div>
        <div>
          <p className="font-display text-2xl">{monthPages.toLocaleString()}쪽</p>
          <p className="text-xs text-[#f3e7cf]/65">이번 달</p>
        </div>
      </div>
    </div>
  );
}

function ClothCover({
  title,
  author,
  large = false,
}: {
  title: string;
  author?: string;
  large?: boolean;
}) {
  return (
    <div
      className="cloth-cover flex h-full w-full p-2 text-[#f3e7cf]"
      style={{ backgroundColor: coverColor(title) }}
    >
      <div className="cloth-frame flex w-full flex-col items-center justify-between px-1.5 py-2.5 text-center">
        <span className="block h-1.5 w-1.5 rotate-45 bg-[var(--brass-bright)]" aria-hidden />
        <p className={`line-clamp-4 font-display leading-snug ${large ? "text-lg" : "text-base"}`}>
          {title}
        </p>
        <p className="line-clamp-1 text-xs text-[#f3e7cf]/85">{author}</p>
      </div>
    </div>
  );
}

function Cover({
  record,
  child,
  showChild,
}: {
  record: RecordItem;
  child?: Child;
  showChild: boolean;
}) {
  const { book } = record;
  return (
    <div className="book-cover relative overflow-hidden rounded-[3px]" style={{ aspectRatio: "3 / 4.2" }}>
      {book.coverUrl ? (
        <img src={book.coverUrl} alt={`${book.title} 표지`} className="h-full w-full object-cover" loading="lazy" />
      ) : (
        <ClothCover title={book.title} author={book.author} />
      )}
      {record.status !== "done" && (
        <span className="absolute left-1.5 top-1.5 rounded-sm bg-black/65 px-1.5 py-0.5 text-[8px] font-medium tracking-wide text-[#f3e7cf]">
          {STATUS_LABEL[record.status]}
        </span>
      )}
      {record.book.language === "en" && (
        <span className="absolute right-1.5 top-1.5 rounded-sm border border-[var(--brass)]/70 bg-[#2c3e50]/90 px-1.5 py-0.5 text-[8px] font-bold tracking-widest text-[#f3e7cf]">
          EN
        </span>
      )}
      {showChild && child && (
        <span
          className="absolute bottom-2 right-1.5 flex h-5 w-5 items-center justify-center rounded-full text-[8px] font-bold text-white shadow ring-1 ring-white/60"
          style={{ backgroundColor: displayColor(child.color) }}
          aria-label={`${child.name}의 책`}
        >
          {child.name.slice(0, 1)}
        </span>
      )}
      {record.status === "reading" && progressPercent(record) !== null && (
        <span className="absolute inset-x-0 bottom-0 h-1.5 bg-black/40" aria-hidden>
          <span
            className="block h-full bg-[var(--brass-bright)]"
            style={{ width: `${progressPercent(record)}%` }}
          />
        </span>
      )}
    </div>
  );
}

/* 읽는 중 진행률 그림: 채워지는 막대 + 쪽수·퍼센트 */
function ProgressBar({
  percent,
  color,
  tall = false,
}: {
  percent: number;
  color?: string;
  tall?: boolean;
}) {
  return (
    <div
      className={`w-full overflow-hidden rounded-full ${tall ? "h-3.5 bg-[var(--border)]" : "h-2 bg-[var(--surface-alt)]"}`}
      role="progressbar"
      aria-valuenow={percent}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={`읽기 진행률 ${percent}%`}
    >
      <div
        className="h-full rounded-full transition-[width] duration-300"
        style={{ width: `${percent}%`, backgroundColor: color ?? "var(--accent)" }}
      />
    </div>
  );
}

function ProgressLine({ record, color }: { record: RecordItem; color?: string }) {
  const percent = progressPercent(record);
  if (percent === null) {
    return (
      <p className="mt-1 text-xs font-medium text-[#f3e7cf]/70">
        {record.currentPage > 0
          ? `${record.currentPage.toLocaleString()}쪽까지 읽었어요`
          : "아직 쪽수를 적지 않았어요"}
      </p>
    );
  }
  return (
    <div className="mt-1.5">
      <ProgressBar percent={percent} color={color} />
      <p className="mt-1 text-xs font-semibold text-[#f3e7cf]/90">
        {record.currentPage.toLocaleString()}/{record.book.pages?.toLocaleString()}쪽 · {percent}%
      </p>
    </div>
  );
}

function EmptyShelf({ hasAny, onScan }: { hasAny: boolean; onScan: () => void }) {
  return (
    <div className="wood-panel mt-4 rounded-2xl px-6 py-6 text-center">
      <BookOpen size={32} className="mx-auto text-[var(--brass-bright)]" />
      <p className="mt-2 font-display text-xl text-[#f3e7cf]">
        {hasAny ? "조건에 맞는 책이 없어요" : "아직 책장이 비어 있어요"}
      </p>
      <p className="mt-1 text-sm text-[#f3e7cf]/65">
        {hasAny
          ? "검색어나 필터를 바꿔 보세요."
          : "다 읽은 책 뒷면 바코드를 찍으면 이 선반에 표지가 꽂혀요."}
      </p>
      <div className="shelf-plank mx-auto mt-4 max-w-56" aria-hidden />
      {!hasAny && (
        <button
          type="button"
          onClick={onScan}
          className="mt-4 inline-flex items-center gap-2 rounded-xl border border-[#dcbc6a]/60 bg-[linear-gradient(180deg,#c9a44e,#a87f34)] px-5 py-2.5 font-display text-lg text-[#2a1a10]"
        >
          <ScanBarcode size={20} /> 첫 책 기록하기
        </button>
      )}
    </div>
  );
}

/* ---------- 독서 배지 · 서재 등급 · 오늘의 독서 ---------- */

type BadgeDef = {
  id: string;
  name: string;
  desc: string;
  icon: LucideIcon;
  color: string;
  current: number;
  target: number;
  unit: string;
};

const READING_LEVELS = [
  { min: 0, title: "새 서가" },
  { min: 30, title: "책장지기" },
  { min: 80, title: "서재의 안내자" },
  { min: 160, title: "서점지기" },
  { min: 280, title: "서가의 주인" },
  { min: 450, title: "페이지로그 수호자" },
  { min: 700, title: "전설의 서점지기" },
];

function readingBadges(records: RecordItem[]): BadgeDef[] {
  const done = records.filter((r) => r.status === "done");
  const pages = done.reduce((sum, r) => sum + (r.book.pages ?? 0), 0);
  const english = done.filter((r) => r.book.language === "en").length;
  const categories = new Set(done.map((r) => categoryLabel(r.book.category)).filter((c) => c !== "미분류"));
  const byCategory = (name: string) => done.filter((r) => categoryLabel(r.book.category) === name).length;
  const fiveStars = done.filter((r) => r.rating >= 5).length;
  const memos = records.filter((r) => r.memo.trim()).length;
  const thickest = Math.max(0, ...done.map((r) => r.book.pages ?? 0));
  const monthCounts = new Map<string, number>();
  const readDays = new Set<string>();
  for (const r of done) {
    monthCounts.set(r.readDate.slice(0, 7), (monthCounts.get(r.readDate.slice(0, 7)) ?? 0) + 1);
    readDays.add(r.readDate);
  }
  const bestMonth = Math.max(0, ...monthCounts.values());
  const rereads = done.length - new Set(done.map((r) => r.book.id)).size;

  const defs: [string, string, string, LucideIcon, string, number, number, string][] = [
    ["first", "첫 책", "책 1권 다 읽기", Bookmark, "#6e2b25", done.length, 1, "권"],
    ["books5", "작은 책탑", "책 5권 다 읽기", BookMarked, "#3e6b5a", done.length, 5, "권"],
    ["books10", "서가 탐험가", "책 10권 다 읽기", Telescope, "#46586e", done.length, 10, "권"],
    ["books20", "서재의 사서", "책 20권 다 읽기", Library, "#5b3a5e", done.length, 20, "권"],
    ["books50", "서가의 주인", "책 50권 다 읽기", Crown, "#b08d3e", done.length, 50, "권"],
    ["books100", "백 권의 독서가", "책 100권 다 읽기", Trophy, "#7a3b2e", done.length, 100, "권"],
    ["pages1000", "천 쪽의 여정", "합쳐서 1,000쪽 읽기", ScrollText, "#274156", pages, 1000, "쪽"],
    ["pages5000", "오천 쪽의 기록", "합쳐서 5,000쪽 읽기", BookOpen, "#33523f", pages, 5000, "쪽"],
    ["pages10000", "만 쪽의 서재", "합쳐서 10,000쪽 읽기", Gem, "#2f5d5a", pages, 10000, "쪽"],
    ["en1", "첫 원서", "영어책 1권 다 읽기", Globe, "#46586e", english, 1, "권"],
    ["en5", "원서 독자", "영어책 5권 다 읽기", Languages, "#8a6d3b", english, 5, "권"],
    ["en20", "원서의 서가", "영어책 20권 다 읽기", Landmark, "#4a3a5e", english, 20, "권"],
    ["cat3", "분야 탐험", "서로 다른 분야 3가지 읽기", Compass, "#a0522d", categories.size, 3, "분야"],
    ["cat5", "폭넓은 서가", "서로 다른 분야 5가지 읽기", KeyRound, "#7a5a34", categories.size, 5, "분야"],
    ["science", "과학의 서가", "과학책 3권 다 읽기", FlaskConical, "#2f5d50", byCategory("과학"), 3, "권"],
    ["math", "수학의 서가", "수학책 3권 다 읽기", Calculator, "#33506e", byCategory("수학"), 3, "권"],
    ["story", "이야기 수집가", "이야기·문학 5권 다 읽기", BookMarked, "#7b2d3b", byCategory("이야기·문학"), 5, "권"],
    ["history", "역사의 서가", "역사·사회 3권 다 읽기", Landmark, "#6b4423", byCategory("역사·사회"), 3, "권"],
    ["art", "예술의 서가", "예술책 3권 다 읽기", Palette, "#5e3a5e", byCategory("예술"), 3, "권"],
    ["star5", "별 다섯 개", "별점 5점 책 1권 남기기", Star, "#b08d3e", fiveStars, 1, "권"],
    ["star5x5", "명작 선집", "별점 5점 책 5권 남기기", Bookmark, "#8a6d1f", fiveStars, 5, "권"],
    ["month5", "한 달의 독서", "한 달에 5권 다 읽기", CalendarDays, "#2e5a6b", bestMonth, 5, "권"],
    ["month10", "몰입의 한 달", "한 달에 10권 다 읽기", Flame, "#9a4a1f", bestMonth, 10, "권"],
    ["days7", "일곱 날의 독서", "서로 다른 날 7일 책 다 읽기", Lamp, "#4a4a6e", readDays.size, 7, "일"],
    ["memo3", "독서 노트", "한줄 메모 3개 남기기", Feather, "#3e5a4a", memos, 3, "개"],
    ["thick300", "두꺼운 책", "300쪽 이상 책 다 읽기", BookCopy, "#5d3a21", thickest, 300, "쪽"],
    ["thick500", "고전 대작", "500쪽 이상 책 다 읽기", Archive, "#4a2e3e", thickest, 500, "쪽"],
    ["reread", "다시 읽는 책", "읽었던 책 다시 읽기", RotateCcw, "#7b2d4e", rereads, 1, "번"],
  ];
  return defs.map(([id, name, desc, icon, color, current, target, unit]) => ({
    id, name, desc, icon, color, current, target, unit,
  }));
}

function readingXp(records: RecordItem[], badges: BadgeDef[]): number {
  const done = records.filter((r) => r.status === "done");
  const pages = done.reduce((sum, r) => sum + (r.book.pages ?? 0), 0);
  const earned = badges.filter((b) => b.current >= b.target).length;
  return done.length * 10 + Math.floor(pages / 100) * 2 + earned * 15;
}

const DAILY_QUESTS = [
  { text: "오늘 책 1권 다 읽고 기록하기", check: (today: RecordItem[]) => today.some((r) => r.status === "done") },
  { text: "오늘 영어책 1권 기록하기", check: (today: RecordItem[]) => today.some((r) => r.book.language === "en") },
  { text: "오늘 별점 남기기", check: (today: RecordItem[]) => today.some((r) => r.rating > 0) },
  { text: "오늘 한줄 메모 남기기", check: (today: RecordItem[]) => today.some((r) => r.memo.trim()) },
  { text: "오늘 읽는 중 책 쪽수 적기", check: (today: RecordItem[]) => today.some((r) => r.status === "reading" && r.currentPage > 0) },
  { text: "오늘 100쪽 이상 책 다 읽기", check: (today: RecordItem[]) => today.some((r) => r.status === "done" && (r.book.pages ?? 0) > 100) },
];

function ReadingBadges({
  records,
  children,
  selectedChild,
  onSelectChild,
  onScan,
}: {
  records: RecordItem[];
  children: Child[];
  selectedChild: number | "all";
  onSelectChild: (id: number | "all") => void;
  onScan: () => void;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const child =
    selectedChild !== "all"
      ? children.find((c) => c.id === selectedChild)
      : children[0];
  if (!child) {
    return (
      <div className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-6 py-7 text-center shadow-sm">
        <Medal size={40} className="mx-auto text-[var(--dim)]" />
        <p className="mt-3 font-display text-xl">아이를 먼저 추가해 주세요</p>
      </div>
    );
  }
  const mine = records.filter((r) => r.childId === child.id);
  const badges = readingBadges(mine);
  const earned = badges.filter((b) => b.current >= b.target);
  const xp = readingXp(mine, badges);
  const levelIndex = READING_LEVELS.reduce((acc, l, i) => (xp >= l.min ? i : acc), 0);
  const level = READING_LEVELS[levelIndex] ?? READING_LEVELS[0]!;
  const next = READING_LEVELS[levelIndex + 1];
  const levelPercent = next
    ? Math.min(100, Math.round(((xp - level.min) / (next.min - level.min)) * 100))
    : 100;
  const today = todayISO();
  const daySeed = Number(today.replaceAll("-", ""));
  const quest = DAILY_QUESTS[daySeed % DAILY_QUESTS.length] ?? DAILY_QUESTS[0]!;
  const questDone = quest.check(mine.filter((r) => r.readDate === today));
  const pickedBadge = badges.find((b) => b.id === picked) ?? null;
  const nextBadge = badges
    .filter((b) => b.current < b.target)
    .sort((a, b) => b.current / b.target - a.current / a.target)[0];

  return (
    <div className="mt-4 space-y-4">
      {children.length > 1 && (
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="배지 볼 아이 선택">
          {children.map((c) => (
            <button
              key={c.id}
              type="button"
              role="tab"
              aria-selected={child.id === c.id}
              onClick={() => { onSelectChild(c.id); setPicked(null); }}
              className={`flex items-center gap-1.5 rounded-lg border px-4 py-2 font-display text-base tracking-wide ${
                child.id === c.id
                  ? "border-transparent text-white shadow"
                  : "border-[var(--border)] bg-[var(--surface)] text-[var(--dim)]"
              }`}
              style={child.id === c.id ? { backgroundColor: displayColor(c.color) } : undefined}
            >
              <BookMarked size={16} /> {c.name}
            </button>
          ))}
        </div>
      )}

      <section className="wood-panel overflow-hidden rounded-2xl p-5 text-[var(--on-deep)] shadow-md" aria-label="서재 등급">
        <div className="relative flex items-center gap-4">
          <span className="flex h-16 w-16 shrink-0 flex-col items-center justify-center rounded-full border-2 border-[var(--brass)] bg-black/30 font-display text-[var(--brass-bright)] shadow-[inset_0_0_0_3px_rgba(201,164,78,0.35)]">
            <span className="text-[8px] tracking-[0.25em]">등급</span>
            <span className="text-2xl leading-none">{levelIndex + 1}</span>
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm text-[#f3e7cf]/65">{child.name}의 서재 등급</p>
            <p className="font-display text-3xl leading-tight">{level.title}</p>
            <p className="mt-0.5 text-sm text-white/80">
              독서 점수 {xp}점 · 배지 {earned.length}/{badges.length}개
            </p>
          </div>
          <Lamp size={26} className="shrink-0 text-[var(--brass-bright)]" aria-hidden />
        </div>
        <div className="relative mt-4">
          <div className="h-3 overflow-hidden rounded-full bg-white/20" role="progressbar" aria-valuenow={levelPercent} aria-valuemin={0} aria-valuemax={100} aria-label={`다음 레벨까지 ${levelPercent}%`}>
            <div className="h-full rounded-full bg-[linear-gradient(90deg,#a87f34,#dcbc6a)] transition-[width] duration-500" style={{ width: `${levelPercent}%` }} />
          </div>
          <p className="mt-1.5 text-xs text-white/75">
            {next
              ? `다음 단계 ‘${next.title}’까지 ${next.min - xp}점 남았어요`
              : "가장 높은 단계에 올랐어요!"}
          </p>
        </div>
      </section>

      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-sm" aria-label="오늘의 독서">
        <div className="flex items-center gap-3">
          <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${questDone ? "bg-[var(--brass)] text-[#2a1a10]" : "bg-[var(--surface-alt)] text-[var(--accent)]"}`}>
            {questDone ? <Check size={22} /> : <ScrollText size={22} />}
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-xl">오늘의 독서</h2>
            <p className="text-sm text-[var(--dim)]">{quest.text}</p>
          </div>
          {questDone ? (
            <span className="shrink-0 rounded-full bg-[var(--brass)] px-3 py-1 text-sm font-bold text-[#2a1a10]">완료</span>
          ) : (
            <button type="button" onClick={onScan} className="shrink-0 rounded-lg bg-[var(--accent)] px-4 py-2 font-display text-base text-[var(--on-accent)]">
              도전하기
            </button>
          )}
        </div>
        {nextBadge && (
          <p className="mt-3 rounded-xl bg-[var(--surface-alt)] px-4 py-2.5 text-sm">
            다음 배지 <strong>‘{nextBadge.name}’</strong>까지 {nextBadge.desc} — 지금{" "}
            {Math.min(nextBadge.current, nextBadge.target).toLocaleString()}/{nextBadge.target.toLocaleString()}
            {nextBadge.unit}이에요.
          </p>
        )}
      </section>

      <section aria-label="배지 모음">
        <div className="flex items-baseline justify-between px-1">
          <h2 className="font-display text-xl">배지 모음</h2>
          <p className="text-sm text-[var(--dim)]">받은 배지 {earned.length}개 · 눌러서 자세히 보기</p>
        </div>
        {pickedBadge && (
          <div className="sheet-up mt-3 flex items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-sm" role="status">
            <BadgeMedal badge={pickedBadge} size={52} />
            <div className="min-w-0">
              <p className="font-display text-xl">
                {pickedBadge.name}
                {pickedBadge.current >= pickedBadge.target ? " · 획득" : ""}
              </p>
              <p className="text-sm text-[var(--dim)]">
                {pickedBadge.desc} · 지금 {Math.min(pickedBadge.current, pickedBadge.target).toLocaleString()}/
                {pickedBadge.target.toLocaleString()}{pickedBadge.unit}
              </p>
            </div>
          </div>
        )}
        <ul className="mt-3 grid grid-cols-3 gap-3 sm:grid-cols-4">
          {badges.map((badge) => {
            const got = badge.current >= badge.target;
            const percent = Math.min(100, Math.round((badge.current / badge.target) * 100));
            return (
              <li key={badge.id}>
                <button
                  type="button"
                  onClick={() => setPicked(picked === badge.id ? null : badge.id)}
                  aria-label={`${badge.name} 배지, ${badge.desc}, ${got ? "획득함" : `${percent}% 진행`}`}
                  aria-pressed={picked === badge.id}
                  className={`flex w-full flex-col items-center rounded-2xl border px-2 py-4 text-center shadow-sm transition ${
                    picked === badge.id
                      ? "border-[var(--brass)] bg-[var(--surface-alt)] ring-1 ring-[var(--brass)]"
                      : "border-[var(--border)] bg-[var(--surface)]"
                  }`}
                >
                  <BadgeMedal badge={badge} size={56} />
                  <span className={`mt-2 text-sm font-bold leading-tight ${got ? "" : "text-[var(--dim)]"}`}>
                    {badge.name}
                  </span>
                  <span className="mt-0.5 line-clamp-2 min-h-6 text-xs leading-tight text-[var(--dim)]">
                    {badge.desc}
                  </span>
                  <span className="mt-2 block h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-alt)]" aria-hidden>
                    <span
                      className="block h-full rounded-full"
                      style={{ width: `${percent}%`, backgroundColor: got ? "var(--brass)" : badge.color }}
                    />
                  </span>
                  <span className="mt-1 text-xs font-semibold text-[var(--dim)]">
                    {got ? "획득" : `${Math.min(badge.current, badge.target).toLocaleString()}/${badge.target.toLocaleString()}${badge.unit}`}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}

function BadgeParty({ badge, onClose }: { badge: BadgeDef; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (ref.current && !ref.current.open) ref.current.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby="party-title"
      onClose={onClose}
      className="party m-auto w-[calc(100%-3rem)] max-w-sm overflow-visible rounded-3xl bg-[var(--surface)] px-6 pb-6 pt-8 text-center text-[var(--text)] backdrop:bg-black/60"
    >
      <Confetti />
      <div className="medal-pop mx-auto w-fit"><BadgeMedal badge={badge} size={112} /></div>
      <h2 id="party-title" className="font-display mt-5 text-4xl">‘{badge.name}’ 배지 획득!</h2>
      <p className="mt-2 text-xl text-[var(--dim)]">{badge.desc} 성공</p>
      <button
        type="button"
        onClick={() => ref.current?.close()}
        className="mt-6 w-full rounded-2xl bg-[var(--accent)] py-3 font-display text-2xl text-[var(--on-accent)]"
      >
        좋아!
      </button>
    </dialog>
  );
}

function BadgeMedal({ badge, size }: { badge: BadgeDef; size: number }) {
  const got = badge.current >= badge.target;
  const Icon = badge.icon;
  return (
    <span
      className="relative flex shrink-0 items-center justify-center rounded-full"
      style={{
        width: size,
        height: size,
        backgroundColor: got ? badge.color : "var(--surface-alt)",
        color: got ? "#f3e7cf" : "var(--dim)",
        boxShadow: got
          ? "inset 0 0 0 2px rgba(220,188,106,0.85), inset 0 0 0 5px rgba(0,0,0,0.18), 0 3px 8px -2px rgba(42,26,16,0.55)"
          : "inset 0 0 0 2px var(--border)",
        filter: got ? undefined : "sepia(0.4)",
      }}
      aria-hidden
    >
      <Icon size={Math.round(size * 0.45)} />
      {!got && (
        <span className="absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full bg-[var(--surface)] text-[var(--dim)] shadow ring-1 ring-[var(--border)]">
          <Lock size={11} />
        </span>
      )}
    </span>
  );
}


function Stats({
  records,
  sessions,
  children,
  selectedChild,
  onOpenRecord,
  onChanged,
}: {
  records: RecordItem[];
  sessions: ReadingSession[];
  children: Child[];
  selectedChild: number | "all";
  onOpenRecord: (id: number) => void;
  onChanged: (message: string) => void;
}) {
  const inScope = (r: RecordItem) => selectedChild === "all" || r.childId === selectedChild;
  const scoped = records.filter((r) => r.status === "done" && inScope(r));
  const reading = records.filter((r) => r.status === "reading" && inScope(r));
  const childById = new Map(children.map((c) => [c.id, c]));

  const byLanguage = (Object.keys(LANGUAGE_LABEL) as Language[])
    .map((lang) => {
      const mine = scoped.filter((r) => r.book.language === lang);
      return {
        lang,
        count: mine.length,
        pages: mine.reduce((sum, r) => sum + (r.book.pages ?? 0), 0),
      };
    })
    .filter((row) => row.count > 0 || row.lang !== "other");

  const categoryMap = new Map<string, { count: number; pages: number }>();
  for (const r of scoped) {
    const label = categoryLabel(r.book.category);
    const entry = categoryMap.get(label) ?? { count: 0, pages: 0 };
    entry.count += 1;
    entry.pages += r.book.pages ?? 0;
    categoryMap.set(label, entry);
  }
  const byCategory = [...categoryMap.entries()]
    .map(([label, v]) => ({ label, ...v }))
    .sort((a, b) => b.count - a.count || b.pages - a.pages);
  const maxCategory = Math.max(1, ...byCategory.map((c) => c.count));
  const totalPages = scoped.reduce((sum, r) => sum + (r.book.pages ?? 0), 0);
  const year = todayISO().slice(0, 4);
  const thisYear = scoped.filter((r) => r.readDate.startsWith(year)).length;

  const months: { key: string; label: string; count: number }[] = [];
  const now = new Date();
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    months.push({
      key,
      label: `${d.getMonth() + 1}월`,
      count: scoped.filter((r) => r.readDate.startsWith(key)).length,
    });
  }
  const maxCount = Math.max(1, ...months.map((m) => m.count));

  return (
    <div className="mt-4 space-y-4">
      <div className="grid grid-cols-3 gap-3">
        <StatCard value={`${scoped.length}권`} label="다 읽은 책" />
        <StatCard value={`${totalPages.toLocaleString()}쪽`} label="읽은 쪽수" />
        <StatCard value={`${thisYear}권`} label={`${year}년`} />
      </div>

      <ReadingTimeStats
        sessions={sessions.filter((s) => selectedChild === "all" || s.childId === selectedChild)}
        children={children}
        showChild={selectedChild === "all"}
        onChanged={onChanged}
      />

      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-sm" aria-label="월별 읽은 책">
        <h2 className="font-display text-xl">월별 읽은 책</h2>
        <div className="mt-4 flex items-end justify-between gap-2" style={{ height: 140 }}>
          {months.map((m) => (
            <div key={m.key} className="flex flex-1 flex-col items-center justify-end gap-1.5 self-stretch">
              <span className="text-sm font-bold">{m.count > 0 ? m.count : ""}</span>
              <div
                className="w-full max-w-10 rounded-t-md bg-[linear-gradient(180deg,var(--brass-bright),var(--brass))]"
                style={{ height: `${Math.max(4, (m.count / maxCount) * 96)}px`, opacity: m.count === 0 ? 0.25 : 1 }}
                role="img"
                aria-label={`${m.label} ${m.count}권`}
              />
              <span className="text-xs text-[var(--dim)]">{m.label}</span>
            </div>
          ))}
        </div>
      </section>

      {reading.length > 0 && (
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-sm" aria-label="읽는 중 진행률">
          <h2 className="font-display text-xl">읽는 중</h2>
          <ul className="mt-3 space-y-3">
            {reading.map((record) => {
              const percent = progressPercent(record);
              const child = childById.get(record.childId);
              return (
                <li key={record.id}>
                  <button
                    type="button"
                    onClick={() => onOpenRecord(record.id)}
                    aria-label={`${record.book.title} 쪽수 적기`}
                    className="block w-full text-left"
                  >
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="min-w-0 truncate font-semibold">{record.book.title}</span>
                      <span className="shrink-0 text-sm text-[var(--dim)]">
                        {selectedChild === "all" && child ? `${child.name} · ` : ""}
                        {record.book.pages
                          ? `${record.currentPage.toLocaleString()}/${record.book.pages.toLocaleString()}쪽`
                          : `${record.currentPage.toLocaleString()}쪽까지`}
                        {percent !== null ? ` · ${percent}%` : ""}
                      </span>
                    </span>
                    {percent !== null && (
                      <span className="mt-1.5 block">
                        <ProgressBar percent={percent} color={child ? displayColor(child.color) : undefined} tall />
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-sm" aria-label="한글책 영어책">
        <h2 className="font-display text-xl">한글책 · 영어책</h2>
        <p className="mt-0.5 text-xs text-[var(--dim)]">다 읽은 책 기준</p>
        {scoped.length === 0 ? (
          <p className="mt-3 text-sm text-[var(--dim)]">다 읽은 책이 생기면 여기에 나눠서 보여요.</p>
        ) : (
          <>
            <div className="mt-3 flex h-4 w-full overflow-hidden rounded-full bg-[var(--surface-alt)]" role="img" aria-label={byLanguage.map((r) => `${LANGUAGE_LABEL[r.lang]} ${r.count}권`).join(", ")}>
              {byLanguage.map((row) => (
                <div
                  key={row.lang}
                  className="h-full"
                  style={{
                    width: `${(row.count / scoped.length) * 100}%`,
                    backgroundColor:
                      row.lang === "ko" ? "#3e6b5a" : row.lang === "en" ? "#46586e" : "#6e4a5e",
                  }}
                />
              ))}
            </div>
            <ul className="mt-3 space-y-2">
              {byLanguage.map((row) => (
                <li key={row.lang} className="flex items-baseline justify-between">
                  <span className="flex items-center gap-2 font-semibold">
                    <span
                      className="h-3 w-3 rounded-full"
                      style={{
                        backgroundColor:
                          row.lang === "ko" ? "#3e6b5a" : row.lang === "en" ? "#46586e" : "#6e4a5e",
                      }}
                      aria-hidden
                    />
                    {LANGUAGE_LABEL[row.lang]}
                  </span>
                  <span className="text-sm text-[var(--dim)]">
                    {row.count}권 ({Math.round((row.count / scoped.length) * 100)}%) ·{" "}
                    {row.pages.toLocaleString()}쪽
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-sm" aria-label="분야별 독서량">
        <h2 className="font-display text-xl">분야별</h2>
        <p className="mt-0.5 text-xs text-[var(--dim)]">다 읽은 책 기준</p>
        {byCategory.length === 0 ? (
          <p className="mt-3 text-sm text-[var(--dim)]">다 읽은 책이 생기면 분야별로 보여요.</p>
        ) : (
          <ul className="mt-3 space-y-3">
            {byCategory.map((row) => (
              <li key={row.label}>
                <div className="flex items-baseline justify-between">
                  <span className="font-semibold">{row.label}</span>
                  <span className="text-sm text-[var(--dim)]">
                    {row.count}권 · {row.pages.toLocaleString()}쪽
                  </span>
                </div>
                <div className="mt-1.5 h-3 overflow-hidden rounded-full bg-[var(--surface-alt)]">
                  <div
                    className="h-full rounded-full bg-[var(--accent)]"
                    style={{ width: `${(row.count / maxCategory) * 100}%` }}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {selectedChild === "all" && children.length > 1 && (
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-sm" aria-label="아이별 독서량">
          <h2 className="font-display text-xl">아이별 독서량</h2>
          <ul className="mt-3 space-y-3">
            {children.map((child) => {
              const mine = records.filter((r) => r.childId === child.id && r.status === "done");
              const pages = mine.reduce((sum, r) => sum + (r.book.pages ?? 0), 0);
              const max = Math.max(
                1,
                ...children.map(
                  (c) => records.filter((r) => r.childId === c.id && r.status === "done").length,
                ),
              );
              return (
                <li key={child.id}>
                  <div className="flex items-baseline justify-between">
                    <span className="flex items-center gap-2 font-semibold">
                      <span className="h-3 w-3 rounded-full" style={{ backgroundColor: displayColor(child.color) }} aria-hidden />
                      {child.name}
                    </span>
                    <span className="text-sm text-[var(--dim)]">
                      {mine.length}권 · {pages.toLocaleString()}쪽
                    </span>
                  </div>
                  <div className="mt-1.5 h-3 overflow-hidden rounded-full bg-[var(--surface-alt)]">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${(mine.length / max) * 100}%`, backgroundColor: displayColor(child.color) }}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

// 독서 타이머 누적: 오늘·이번 달·전체와 최근 6개월 월별 시간, 최근 기록(삭제 가능).
function ReadingTimeStats({
  sessions,
  children,
  showChild,
  onChanged,
}: {
  sessions: ReadingSession[];
  children: Child[];
  showChild: boolean;
  onChanged: (message: string) => void;
}) {
  const done = sessions.filter((s) => !s.running);
  const today = todayISO();
  const month = today.slice(0, 7);
  const sum = (match: (s: ReadingSession) => boolean) =>
    done.filter(match).reduce((acc, s) => acc + s.seconds, 0);
  const todaySeconds = sum((s) => s.date === today);
  const monthSeconds = sum((s) => s.date.startsWith(month));
  const totalSeconds = sum(() => true);

  const months: { key: string; label: string; seconds: number }[] = [];
  const now = new Date();
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    months.push({
      key,
      label: `${d.getMonth() + 1}월`,
      seconds: sum((s) => s.date.startsWith(key)),
    });
  }
  const maxSeconds = Math.max(1, ...months.map((m) => m.seconds));
  const childName = (id: number) => children.find((c) => c.id === id)?.name ?? "";

  const remove = useMutation({
    mutationFn: (sessionId: number) => api.deleteSession({ sessionId }),
    onSuccess: () => onChanged("독서 시간 기록을 지웠어요."),
    onError: () => onChanged("지우지 못했어요. 다시 눌러 주세요."),
  });

  return (
    <section
      className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-sm"
      aria-label="독서 시간"
    >
      <h2 className="flex items-center gap-2 font-display text-xl">
        <Timer size={19} className="text-[var(--brass)]" aria-hidden />
        독서 시간
      </h2>
      <div className="mt-3 grid grid-cols-3 gap-3 text-center">
        <div>
          <p className="font-display text-2xl leading-tight">{formatDuration(todaySeconds)}</p>
          <p className="text-xs text-[var(--dim)]">오늘</p>
        </div>
        <div>
          <p className="font-display text-2xl leading-tight">{formatDuration(monthSeconds)}</p>
          <p className="text-xs text-[var(--dim)]">이번 달</p>
        </div>
        <div>
          <p className="font-display text-2xl leading-tight">{formatDuration(totalSeconds)}</p>
          <p className="text-xs text-[var(--dim)]">지금까지</p>
        </div>
      </div>

      <div className="mt-4 flex items-end justify-between gap-2" style={{ height: 120 }}>
        {months.map((m) => (
          <div key={m.key} className="flex flex-1 flex-col items-center justify-end gap-1.5 self-stretch">
            <span className="text-xs font-bold tabular-nums">
              {m.seconds > 0 ? formatDuration(m.seconds) : ""}
            </span>
            <div
              className="w-full max-w-10 rounded-t-md bg-[linear-gradient(180deg,var(--accent),var(--deep))]"
              style={{
                height: `${Math.max(4, (m.seconds / maxSeconds) * 76)}px`,
                opacity: m.seconds === 0 ? 0.2 : 1,
              }}
              role="img"
              aria-label={`${m.label} 독서 시간 ${formatDuration(m.seconds)}`}
            />
            <span className="text-xs text-[var(--dim)]">{m.label}</span>
          </div>
        ))}
      </div>

      {done.length === 0 ? (
        <p className="mt-3 text-sm text-[var(--dim)]">
          아직 타이머 기록이 없어요. 책장에서 읽기 시작 버튼을 눌러 보세요.
        </p>
      ) : (
        <ul className="mt-4 divide-y divide-[var(--border)]">
          {done.slice(0, 10).map((s) => (
            <li key={s.id} className="flex items-center gap-2 py-2">
              <span className="text-sm text-[var(--dim)]">{formatDate(s.date)}</span>
              {showChild && <span className="text-sm font-medium">{childName(s.childId)}</span>}
              <span className="ml-auto font-display text-lg tabular-nums">
                {formatDuration(s.seconds)}
              </span>
              <button
                type="button"
                aria-label={`${formatDate(s.date)} 독서 시간 ${formatDuration(s.seconds)} 기록 지우기`}
                onClick={() => remove.mutate(s.id)}
                disabled={remove.isPending}
                className="flex h-8 w-8 min-h-0 items-center justify-center rounded-full text-[var(--dim)] disabled:opacity-50"
              >
                <Trash2 size={15} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function StatCard({ value, label }: { value: string; label: string }) {
  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-3 py-4 text-center shadow-sm">
      <p className="font-display text-2xl leading-tight">{value}</p>
      <p className="mt-0.5 text-xs text-[var(--dim)]">{label}</p>
    </div>
  );
}

/* ---------- 공용 시트 ---------- */

function Sheet({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 sm:items-center" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" aria-label="닫기" className="absolute inset-0 cursor-default" onClick={onClose} />
      <div className="sheet-up relative max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl border border-[var(--border)] bg-[var(--surface)] p-5 pb-safe-offset-5 shadow-2xl sm:rounded-2xl">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="font-display text-2xl tracking-wide">{title}</h2>
          <button
            type="button"
            aria-label="닫기"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--surface-alt)]"
          >
            <X size={20} />
          </button>
        </div>
        <div className="brass-rule mb-4" aria-hidden />
        {children}
      </div>
    </div>
  );
}

function Stars({ value, onChange }: { value: number; onChange?: (v: number) => void }) {
  return (
    <div className="flex gap-1" role={onChange ? "radiogroup" : undefined} aria-label={`별점 ${value}점`}>
      {[1, 2, 3, 4, 5].map((n) => {
        const filled = n <= value;
        const star = (
          <Star size={28} className={filled ? "text-[var(--brass)]" : "text-[var(--border)]"} fill={filled ? "currentColor" : "none"} />
        );
        return onChange ? (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={value === n}
            aria-label={`${n}점`}
            onClick={() => onChange(value === n ? 0 : n)}
            className="p-0.5"
          >
            {star}
          </button>
        ) : (
          <span key={n} className="p-0.5">{star}</span>
        );
      })}
    </div>
  );
}

function StatusPicker({ value, onChange }: { value: Status | null; onChange: (s: Status) => void }) {
  return (
    <div className="grid grid-cols-3 gap-1 rounded-2xl bg-[var(--surface-alt)] p-1" role="radiogroup" aria-label="읽기 상태">
      {(Object.keys(STATUS_LABEL) as Status[]).map((s) => (
        <button
          key={s}
          type="button"
          role="radio"
          aria-checked={value === s}
          onClick={() => onChange(s)}
          className={`rounded-xl py-2 text-sm font-semibold ${
            value === s ? "bg-[var(--surface)] shadow-sm" : "text-[var(--dim)]"
          }`}
        >
          {STATUS_LABEL[s]}
        </button>
      ))}
    </div>
  );
}

function ChildPicker({
  children,
  value,
  onChange,
}: {
  children: Child[];
  value: number;
  onChange: (id: number) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="누가 읽었나요">
      {children.map((child) => (
        <button
          key={child.id}
          type="button"
          role="radio"
          aria-checked={value === child.id}
          onClick={() => onChange(child.id)}
          className={`flex items-center gap-1.5 rounded-lg border px-4 py-2 font-display text-base tracking-wide ${
            value === child.id
              ? "border-transparent text-white shadow"
              : "border-[var(--border)] bg-[var(--surface)] text-[var(--dim)]"
          }`}
          style={value === child.id ? { backgroundColor: displayColor(child.color) } : undefined}
        >
          {value === child.id && <Check size={16} />}
          {child.name}
        </button>
      ))}
    </div>
  );
}

function LanguagePicker({
  value,
  onChange,
}: {
  value: Language;
  onChange: (lang: Language) => void;
}) {
  return (
    <div className="grid grid-cols-3 gap-1 rounded-2xl bg-[var(--surface-alt)] p-1" role="radiogroup" aria-label="한글책 영어책">
      {(Object.keys(LANGUAGE_LABEL) as Language[]).map((lang) => (
        <button
          key={lang}
          type="button"
          role="radio"
          aria-checked={value === lang}
          onClick={() => onChange(lang)}
          className={`rounded-xl py-2 text-sm font-semibold ${
            value === lang ? "bg-[var(--surface)] shadow-sm" : "text-[var(--dim)]"
          }`}
        >
          {LANGUAGE_LABEL[lang]}
        </button>
      ))}
    </div>
  );
}

function CategoryPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (category: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="책 분야">
      {CATEGORIES.map((category) => (
        <button
          key={category}
          type="button"
          role="radio"
          aria-checked={value === category}
          onClick={() => onChange(value === category ? "" : category)}
          className={`rounded-full px-3 py-1.5 text-sm font-medium ${
            value === category
              ? "bg-[var(--deep)] text-[var(--on-deep)]"
              : "border border-[var(--border)] bg-[var(--surface)] text-[var(--dim)]"
          }`}
        >
          {category}
        </button>
      ))}
    </div>
  );
}

/* 읽는 중일 때 지금까지 읽은 쪽수 입력 + 진행률 미리보기 */
function CurrentPageField({
  id,
  value,
  onChange,
  totalPages,
  fieldProps,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  totalPages: string;
  fieldProps: Record<string, unknown>;
}) {
  const current = Number(value) || 0;
  const total = Number(totalPages) || 0;
  const percent = total > 0 ? Math.min(100, Math.round((current / total) * 100)) : null;
  return (
    <div className="rounded-2xl bg-[var(--surface-alt)] px-4 py-3">
      <label htmlFor={id} className={labelClass}>
        지금 몇 쪽까지 읽었나요?
      </label>
      <div className="flex items-center gap-2">
        <input
          id={id}
          {...fieldProps}
          aria-label="지금까지 읽은 쪽수"
          inputMode="numeric"
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/\D/g, ""))}
          placeholder="예: 128"
          className="w-28 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 outline-none focus:border-[var(--accent)]"
        />
        <span className="text-sm text-[var(--dim)]">
          {total > 0 ? `/ ${total.toLocaleString()}쪽` : "쪽"}
          {percent !== null ? ` · ${percent}%` : ""}
        </span>
      </div>
      {percent !== null && (
        <div className="mt-2.5">
          <ProgressBar percent={percent} tall />
        </div>
      )}
    </div>
  );
}

const inputClass =
  "w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 outline-none focus:border-[var(--brass)]";
const labelClass = "mb-1.5 block text-sm font-semibold tracking-wide text-[var(--dim)]";

/* ---------- 스캔 후 확인·저장 ---------- */

function ConfirmSheet({
  lookup,
  children,
  defaultChildId,
  onClose,
  onSaved,
}: {
  lookup: Lookup;
  children: Child[];
  defaultChildId: number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const book = lookup.book;
  const [title, setTitle] = useState(book?.title ?? "");
  const [author, setAuthor] = useState(book?.author ?? "");
  const [publisher, setPublisher] = useState(book?.publisher ?? "");
  const [pages, setPages] = useState(book?.pages ? String(book.pages) : "");
  const [childId, setChildId] = useState(defaultChildId);
  const [status, setStatus] = useState<Status | null>(null);
  const [rating, setRating] = useState(0);
  const [currentPage, setCurrentPage] = useState("");
  const [language, setLanguage] = useState<Language>(book?.language ?? "ko");
  const [category, setCategory] = useState(book?.category ?? "");
  const [memo, setMemo] = useState("");
  const [readDate, setReadDate] = useState(todayISO());
  const [error, setError] = useState("");

  const save = useMutation({
    mutationFn: (status: Status) =>
      api.saveRecord({
        childId,
        book: {
          isbn: lookup.isbn,
          title: title.trim(),
          author: author.trim(),
          publisher: publisher.trim(),
          pages: pages ? Number(pages) : null,
          description: book?.description ?? "",
          language,
          category,
          coverBlobKey: book?.coverBlobKey ?? null,
        },
        status,
        rating,
        currentPage: currentPage ? Number(currentPage) : 0,
        memo: memo.trim(),
        readDate,
      }),
    onSuccess: onSaved,
    onError: () => setError("저장하지 못했어요. 다시 시도해 주세요."),
  });

  const recordedNames = children
    .filter((c) => lookup.recordedChildIds.includes(c.id))
    .map((c) => c.name);

  const reachedEnd = status === "reading" && Number(pages) > 0 && Number(currentPage) >= Number(pages);

  function submit() {
    if (!title.trim()) {
      setError("책 제목을 입력해 주세요.");
      return;
    }
    if (!status) {
      setError("다 읽었는지, 읽는 중인지 골라 주세요.");
      return;
    }
    setError("");
    save.mutate(reachedEnd ? "done" : status);
  }

  return (
    <Sheet title={lookup.found ? "이 책이 맞나요?" : "제목을 적어 주세요"} onClose={onClose}>
      {!lookup.found && (
        <p className="mb-4 rounded-xl bg-[var(--surface-alt)] px-4 py-3 text-sm leading-relaxed">
          {lookup.book?.coverUrl
            ? "표지는 찾았어요. 표지를 보고 제목만 적어 주면 기록할 수 있어요."
            : `ISBN ${lookup.isbn} 책을 찾지 못했어요. 제목만 입력해도 기록할 수 있어요.`}
        </p>
      )}
      {lookup.found && SOURCE_LABEL[lookup.source] && (
        <p className="mb-3 flex items-center gap-1.5 text-sm text-[var(--dim)]">
          <BookMarked size={15} className="shrink-0 text-[var(--brass)]" />
          {SOURCE_LABEL[lookup.source]} · 내용이 맞는지 확인해 주세요
        </p>
      )}
      {recordedNames.length > 0 && (
        <p className="mb-4 rounded-xl border border-[var(--brass)]/50 bg-[var(--surface-alt)] px-4 py-3 text-sm font-medium">
          {recordedNames.join(", ")}의 책장에 이미 있는 책이에요. 다시 읽었다면 새 기록으로 남길 수 있어요.
        </p>
      )}

      <div className="flex gap-4">
        <div className="book-cover w-24 shrink-0 overflow-hidden rounded-[3px]" style={{ aspectRatio: "3 / 4.2" }}>
          {book?.coverUrl ? (
            <img src={book.coverUrl} alt={`${title || "책"} 표지`} className="h-full w-full object-cover" />
          ) : (
            <ClothCover title={title || "표지 없음"} author={author} />
          )}
        </div>
        <div className="min-w-0 flex-1 space-y-3">
          <div>
            <label htmlFor="confirm-title" className={labelClass}>제목</label>
            <input id="confirm-title" {...FIELDS.saveRecord.book.title} value={title} onChange={(e) => setTitle(e.target.value)} className={inputClass} placeholder="책 제목" />
          </div>
          <div>
            <label htmlFor="confirm-author" className={labelClass}>저자</label>
            <input id="confirm-author" {...FIELDS.saveRecord.book.author} value={author} onChange={(e) => setAuthor(e.target.value)} className={inputClass} placeholder="저자" />
          </div>
        </div>
      </div>

      {/* 읽던 책이 완독으로 잘못 들어가지 않도록 맨 위에서 직접 고르게 한다. */}
      <div className="mt-5 mb-5">
        <p className={labelClass}>어디까지 읽었나요?</p>
        <StatusPicker
          value={status}
          onChange={(s) => {
            setStatus(s);
            setError("");
          }}
        />
        {status === "reading" && (
          <div className="mt-3">
            <CurrentPageField
              id="confirm-current-page"
              value={currentPage}
              onChange={setCurrentPage}
              totalPages={pages}
              fieldProps={FIELDS.saveRecord.currentPage}
            />
            {reachedEnd && (
              <p className="mt-2 text-sm font-medium">마지막 쪽이에요. 다 읽은 책으로 꽂을게요.</p>
            )}
          </div>
        )}
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="confirm-publisher" className={labelClass}>출판사</label>
          <input id="confirm-publisher" {...FIELDS.saveRecord.book.publisher} value={publisher} onChange={(e) => setPublisher(e.target.value)} className={inputClass} placeholder="출판사" />
        </div>
        <div>
          <label htmlFor="confirm-pages" className={labelClass}>쪽수</label>
          <input id="confirm-pages" {...FIELDS.saveRecord.book.pages} inputMode="numeric" value={pages} onChange={(e) => setPages(e.target.value.replace(/\D/g, ""))} className={inputClass} placeholder="예: 128" />
        </div>
      </div>

      <div className="mt-5">
        <p className={labelClass}>누구의 책인가요?</p>
        <ChildPicker children={children} value={childId} onChange={setChildId} />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3">
        <div>
          <p className={labelClass}>한글책인가요, 영어책인가요?</p>
          <LanguagePicker value={language} onChange={setLanguage} />
        </div>
        <div>
          <p className={labelClass}>분야</p>
          <CategoryPicker value={category} onChange={setCategory} />
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 items-end gap-3">
        <div>
          <label htmlFor="confirm-date" className={labelClass}>
            <span className="inline-flex items-center gap-1"><CalendarDays size={14} /> 날짜</span>
          </label>
          <input id="confirm-date" aria-label="읽은 날짜" type="date" value={readDate} max={todayISO()} onChange={(e) => setReadDate(e.target.value)} className={inputClass} />
        </div>
        <div>
          <p className={labelClass}>별점</p>
          <Stars value={rating} onChange={setRating} />
        </div>
      </div>

      <div className="mt-4">
        <label htmlFor="confirm-memo" className={labelClass}>한줄 메모 (선택)</label>
        <input id="confirm-memo" {...FIELDS.saveRecord.memo} value={memo} onChange={(e) => setMemo(e.target.value)} className={inputClass} placeholder="재미있었던 장면, 아이의 한마디…" />
      </div>

      {error && <p role="alert" className="mt-3 text-sm font-medium text-[#a03a2a]">{error}</p>}

      <button
        type="button"
        onClick={submit}
        disabled={save.isPending}
        className="mt-5 w-full rounded-2xl bg-[var(--accent)] py-3.5 font-display text-xl text-[var(--on-accent)] disabled:opacity-60"
      >
        {save.isPending ? "꽂는 중이에요…" : "책장에 꽂기"}
      </button>
    </Sheet>
  );
}

/* ---------- 기록 상세·수정 ---------- */

function RecordSheet({
  record,
  children,
  onClose,
  onChanged,
}: {
  record: RecordItem;
  children: Child[];
  onClose: () => void;
  onChanged: (message: string, close?: boolean) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [title, setTitle] = useState(record.book.title);
  const [author, setAuthor] = useState(record.book.author);
  const [publisher, setPublisher] = useState(record.book.publisher);
  const [pages, setPages] = useState(record.book.pages ? String(record.book.pages) : "");
  const [language, setLanguage] = useState<Language>(record.book.language);
  const [category, setCategory] = useState(record.book.category);
  const [childId, setChildId] = useState(record.childId);
  const [status, setStatus] = useState<Status>(record.status);
  const [rating, setRating] = useState(record.rating);
  const [currentPage, setCurrentPage] = useState(
    record.currentPage > 0 ? String(record.currentPage) : "",
  );
  const [progressInput, setProgressInput] = useState(String(record.currentPage));
  const [memo, setMemo] = useState(record.memo);
  const [readDate, setReadDate] = useState(record.readDate);
  const [error, setError] = useState("");

  const child = children.find((c) => c.id === record.childId);

  const update = useMutation({
    mutationFn: () =>
      api.updateRecord({
        recordId: record.id,
        childId,
        title: title.trim(),
        author: author.trim(),
        publisher: publisher.trim(),
        pages: pages ? Number(pages) : null,
        language,
        category,
        status,
        rating,
        currentPage: currentPage ? Number(currentPage) : 0,
        memo: memo.trim(),
        readDate,
      }),
    onSuccess: () => onChanged("수정했어요."),
    onError: () => setError("수정하지 못했어요. 다시 시도해 주세요."),
  });

  const remove = useMutation({
    mutationFn: () => api.deleteRecord({ recordId: record.id }),
    onSuccess: () => onChanged("기록을 지웠어요."),
    onError: () => setError("지우지 못했어요. 다시 시도해 주세요."),
  });

  const reread = useMutation({
    mutationFn: () =>
      api.saveRecord({
        childId: record.childId,
        book: {
          isbn: record.book.isbn,
          title: record.book.title,
          author: record.book.author,
          publisher: record.book.publisher,
          pages: record.book.pages,
          description: record.book.description,
          language: record.book.language,
          category: record.book.category,
          coverBlobKey: null,
        },
        status: "done",
        rating: 0,
        currentPage: record.book.pages ?? 0,
        memo: "",
        readDate: todayISO(),
      }),
    onSuccess: () => onChanged("다시 읽은 기록을 남겼어요!"),
    onError: () => setError("기록하지 못했어요. 다시 시도해 주세요."),
  });

  const progress = useMutation({
    mutationFn: (args: { currentPage: number; finish?: boolean }) =>
      api.updateProgress({ recordId: record.id, ...args }),
    onSuccess: (result) => {
      setProgressInput(String(result.currentPage));
      setCurrentPage(result.currentPage > 0 ? String(result.currentPage) : "");
      if (result.status === "done") {
        onChanged("다 읽었어요! 책장에 꽂았어요.");
      } else {
        onChanged(`${result.currentPage.toLocaleString()}쪽까지 저장했어요.`, false);
      }
    },
    onError: () => setError("쪽수를 저장하지 못했어요. 다시 시도해 주세요."),
  });

  if (!editing) {
    return (
      <Sheet title="독서 기록" onClose={onClose}>
        <div className="flex gap-4">
          <div className="book-cover w-28 shrink-0 overflow-hidden rounded-[3px]" style={{ aspectRatio: "3 / 4.2" }}>
            {record.book.coverUrl ? (
              <img src={record.book.coverUrl} alt={`${record.book.title} 표지`} className="h-full w-full object-cover" />
            ) : (
              <ClothCover title={record.book.title} author={record.book.author} large />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="font-display text-2xl leading-snug">{record.book.title}</h3>
            <p className="mt-1 text-sm text-[var(--dim)]">
              {[record.book.author, record.book.publisher].filter(Boolean).join(" · ")}
              {record.book.pages ? ` · ${record.book.pages}쪽` : ""}
            </p>
            <p className="mt-3 flex flex-wrap items-center gap-2 text-sm">
              {child && (
                <span className="rounded-md px-3 py-1 font-display text-white" style={{ backgroundColor: displayColor(child.color) }}>
                  {child.name}
                </span>
              )}
              <span className="rounded-md bg-[var(--surface-alt)] px-3 py-1 font-medium">
                {STATUS_LABEL[record.status]}
              </span>
              <span className="rounded-md bg-[var(--surface-alt)] px-3 py-1 font-medium">
                {LANGUAGE_LABEL[record.book.language]}
              </span>
              <span className="rounded-md bg-[var(--surface-alt)] px-3 py-1 font-medium">
                {categoryLabel(record.book.category)}
              </span>
              <span className="text-[var(--dim)]">{formatDate(record.readDate)}</span>
            </p>
            {record.rating > 0 && (
              <div className="mt-2">
                <Stars value={record.rating} />
              </div>
            )}
          </div>
        </div>

        {record.status === "reading" && (
          <div className="mt-4 rounded-2xl bg-[var(--surface-alt)] px-4 py-4">
            <div className="flex items-baseline justify-between gap-2">
              <p className="font-display text-lg">읽기 진행률</p>
              <p className="text-sm font-semibold">
                {record.currentPage.toLocaleString()}
                {record.book.pages ? ` / ${record.book.pages.toLocaleString()}쪽` : "쪽까지"}
                {progressPercent(record) !== null ? ` · ${progressPercent(record)}%` : ""}
              </p>
            </div>
            {progressPercent(record) !== null ? (
              <>
                <div className="mt-2.5 flex gap-1" role="img" aria-label={`진행률 ${progressPercent(record)}%`}>
                  {Array.from({ length: 10 }, (_, i) => (
                    <span
                      key={i}
                      className="h-4 flex-1 rounded-md"
                      style={{
                        backgroundColor:
                          (progressPercent(record) ?? 0) >= (i + 1) * 10
                            ? (child ? displayColor(child.color) : "var(--accent)")
                            : "var(--surface)",
                        opacity:
                          (progressPercent(record) ?? 0) >= (i + 1) * 10
                            ? 1
                            : (progressPercent(record) ?? 0) > i * 10
                              ? 0.45
                              : 1,
                      }}
                    />
                  ))}
                </div>
                <div className="mt-1.5 flex justify-between text-xs text-[var(--dim)]">
                  <span>0쪽</span>
                  <span>
                    {Math.max(0, (record.book.pages ?? 0) - record.currentPage).toLocaleString()}쪽
                    남았어요
                  </span>
                  <span>{record.book.pages?.toLocaleString()}쪽</span>
                </div>
              </>
            ) : (
              <p className="mt-1 text-sm text-[var(--dim)]">
                전체 쪽수를 적으면 진행률 그림이 나와요. 수정하기에서 쪽수를 넣어 주세요.
              </p>
            )}

            <div className="mt-3.5 flex items-center gap-2">
              <label htmlFor="progress-page" className="shrink-0 text-sm font-semibold">
                지금 몇 쪽?
              </label>
              <input
                id="progress-page"
                {...FIELDS.updateProgress.currentPage}
                aria-label="지금 읽은 쪽수"
                inputMode="numeric"
                value={progressInput}
                onChange={(e) => setProgressInput(e.target.value.replace(/\D/g, ""))}
                className="w-24 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 outline-none focus:border-[var(--accent)]"
              />
              <button
                type="button"
                onClick={() => {
                  setError("");
                  progress.mutate({ currentPage: Number(progressInput) || 0 });
                }}
                disabled={progress.isPending}
                className="shrink-0 rounded-xl bg-[var(--deep)] px-4 py-2.5 font-display text-lg text-[var(--on-deep)] disabled:opacity-60"
              >
                쪽수 저장
              </button>
            </div>
            {record.book.pages ? (
              <input
                type="range"
                aria-label="읽은 쪽수 슬라이더"
                min={0}
                max={record.book.pages}
                value={Math.min(Number(progressInput) || 0, record.book.pages)}
                onChange={(e) => setProgressInput(e.target.value)}
                className="mt-2 w-full accent-[var(--accent)]"
              />
            ) : null}
            <button
              type="button"
              onClick={() => {
                setError("");
                progress.mutate({
                  currentPage: record.book.pages ?? (Number(progressInput) || 0),
                  finish: true,
                });
              }}
              disabled={progress.isPending}
              className="mt-2 w-full rounded-2xl bg-[var(--accent)] py-3 font-display text-lg text-[var(--on-accent)] disabled:opacity-60"
            >
              다 읽었어요
            </button>
          </div>
        )}

        {record.status === "done" && (
          <button
            type="button"
            onClick={() => {
              setStatus("reading");
              setCurrentPage("");
              setEditing(true);
            }}
            className="mt-4 w-full rounded-2xl border border-[var(--border)] py-2.5 text-base font-semibold"
          >
            아직 다 안 읽었어요 (읽는 중으로 바꾸기)
          </button>
        )}

        {record.memo && (
          <p className="mt-4 rounded-xl border-l-2 border-[var(--brass)] bg-[var(--surface-alt)] px-4 py-3 font-display leading-relaxed">
            “{record.memo}”
          </p>
        )}
        {record.book.description && (
          <p className="mt-4 line-clamp-4 text-sm leading-relaxed text-[var(--dim)]">
            {record.book.description}
          </p>
        )}
        {record.book.isbn && (
          <p className="mt-3 text-xs text-[var(--dim)]">ISBN {record.book.isbn}</p>
        )}

        {error && <p role="alert" className="mt-3 text-sm font-medium text-[#a03a2a]">{error}</p>}

        <div className="mt-5 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => reread.mutate()}
            disabled={reread.isPending}
            className="flex items-center justify-center gap-2 rounded-2xl bg-[var(--accent)] py-3 font-display text-lg text-[var(--on-accent)] disabled:opacity-60"
          >
            <RotateCcw size={18} /> 또 읽었어요
          </button>
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="flex items-center justify-center gap-2 rounded-2xl bg-[var(--surface-alt)] py-3 font-display text-lg"
          >
            <Pencil size={18} /> 수정하기
          </button>
        </div>

        {confirmDelete ? (
          <div className="mt-3 flex items-center gap-2 rounded-2xl bg-[#f3ddd3] px-4 py-3 text-sm text-[#7c2d1e]">
            <span className="flex-1 font-medium">이 기록을 지울까요?</span>
            <button type="button" onClick={() => remove.mutate()} disabled={remove.isPending} className="rounded-full bg-[#a03a2a] px-4 py-1.5 font-semibold text-white disabled:opacity-60">
              지우기
            </button>
            <button type="button" onClick={() => setConfirmDelete(false)} className="rounded-full bg-white px-4 py-1.5 font-semibold">
              취소
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            className="mt-3 flex w-full items-center justify-center gap-2 py-2 text-sm font-medium text-[#a03a2a]"
          >
            <Trash2 size={16} /> 기록 지우기
          </button>
        )}
      </Sheet>
    );
  }

  return (
    <Sheet title="기록 수정" onClose={onClose}>
      <button
        type="button"
        onClick={() => setEditing(false)}
        className="mb-3 flex items-center gap-1 text-sm font-medium text-[var(--dim)]"
      >
        <ChevronLeft size={16} /> 돌아가기
      </button>
      <div className="space-y-3">
        <StatusPicker value={status} onChange={setStatus} />
        {status === "reading" && (
          <CurrentPageField
            id="edit-current-page"
            value={currentPage}
            onChange={setCurrentPage}
            totalPages={pages}
            fieldProps={FIELDS.updateRecord.currentPage}
          />
        )}
        <div>
          <label htmlFor="edit-title" className={labelClass}>제목</label>
          <input id="edit-title" {...FIELDS.updateRecord.title} value={title} onChange={(e) => setTitle(e.target.value)} className={inputClass} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="edit-author" className={labelClass}>저자</label>
            <input id="edit-author" {...FIELDS.updateRecord.author} value={author} onChange={(e) => setAuthor(e.target.value)} className={inputClass} />
          </div>
          <div>
            <label htmlFor="edit-publisher" className={labelClass}>출판사</label>
            <input id="edit-publisher" {...FIELDS.updateRecord.publisher} value={publisher} onChange={(e) => setPublisher(e.target.value)} className={inputClass} />
          </div>
        </div>
        <div>
          <p className={labelClass}>누가 읽었나요?</p>
          <ChildPicker children={children} value={childId} onChange={setChildId} />
        </div>
        <div>
          <p className={labelClass}>한글책인가요, 영어책인가요?</p>
          <LanguagePicker value={language} onChange={setLanguage} />
        </div>
        <div>
          <p className={labelClass}>분야</p>
          <CategoryPicker value={category} onChange={setCategory} />
        </div>
        <div className="grid grid-cols-2 items-end gap-3">
          <div>
            <label htmlFor="edit-date" className={labelClass}>읽은 날짜</label>
            <input id="edit-date" aria-label="읽은 날짜" type="date" value={readDate} max={todayISO()} onChange={(e) => setReadDate(e.target.value)} className={inputClass} />
          </div>
          <div>
            <label htmlFor="edit-pages" className={labelClass}>쪽수</label>
            <input id="edit-pages" {...FIELDS.updateRecord.pages} inputMode="numeric" value={pages} onChange={(e) => setPages(e.target.value.replace(/\D/g, ""))} className={inputClass} />
          </div>
        </div>
        <div>
          <p className={labelClass}>별점</p>
          <Stars value={rating} onChange={setRating} />
        </div>
        <div>
          <label htmlFor="edit-memo" className={labelClass}>한줄 메모</label>
          <input id="edit-memo" {...FIELDS.updateRecord.memo} value={memo} onChange={(e) => setMemo(e.target.value)} className={inputClass} />
        </div>
      </div>
      {error && <p role="alert" className="mt-3 text-sm font-medium text-[#a03a2a]">{error}</p>}
      <button
        type="button"
        onClick={() => {
          if (!title.trim()) {
            setError("책 제목을 입력해 주세요.");
            return;
          }
          setError("");
          update.mutate();
        }}
        disabled={update.isPending}
        className="mt-5 w-full rounded-2xl bg-[var(--accent)] py-3.5 font-display text-xl text-[var(--on-accent)] disabled:opacity-60"
      >
        {update.isPending ? "저장 중이에요…" : "수정 저장하기"}
      </button>
    </Sheet>
  );
}

/* ---------- 아이 관리 ---------- */

function ChildManager({
  children,
  onClose,
  onChanged,
}: {
  children: Child[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const [newName, setNewName] = useState("");
  const [newColor, setNewColor] = useState(CHILD_COLORS[2] ?? "#b08d3e");
  const [error, setError] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<number | null>(null);

  const add = useMutation({
    mutationFn: () => api.addChild({ name: newName.trim(), color: newColor }),
    onSuccess: () => {
      setNewName("");
      onChanged();
    },
    onError: () => setError("아이를 추가하지 못했어요."),
  });
  const update = useMutation({
    mutationFn: (args: { childId: number; name: string; color: string }) => api.updateChild(args),
    onSuccess: onChanged,
    onError: () => setError("수정하지 못했어요."),
  });
  const remove = useMutation({
    mutationFn: (childId: number) => api.deleteChild({ childId }),
    onSuccess: () => {
      setDeleteTarget(null);
      onChanged();
    },
    onError: () => setError("지우지 못했어요."),
  });

  return (
    <Sheet title="아이 관리" onClose={onClose}>
      <ul className="space-y-3">
        {children.map((child) => (
          <li key={child.id} className="rounded-2xl bg-[var(--surface-alt)] p-3">
            <div className="flex items-center gap-2">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full font-display text-white" style={{ backgroundColor: displayColor(child.color) }}>
                {child.name.slice(0, 1)}
              </span>
              <input
                aria-label={`${child.name} 이름`}
                {...FIELDS.updateChild.name}
                defaultValue={child.name}
                onBlur={(e) => {
                  const name = e.target.value.trim();
                  if (name && name !== child.name) {
                    update.mutate({ childId: child.id, name, color: child.color });
                  } else {
                    e.target.value = child.name;
                  }
                }}
                className="min-w-0 flex-1 rounded-xl bg-[var(--surface)] px-3 py-2 font-semibold outline-none"
              />
              <button
                type="button"
                aria-label={`${child.name} 삭제`}
                onClick={() => setDeleteTarget(child.id)}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--surface)] text-[#a03a2a]"
              >
                <Trash2 size={17} />
              </button>
            </div>
            <div className="mt-2.5 flex gap-2 pl-11" role="radiogroup" aria-label={`${child.name} 색상`}>
              {CHILD_COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  role="radio"
                  aria-checked={displayColor(child.color) === color}
                  aria-label={`색상 ${color}`}
                  onClick={() => update.mutate({ childId: child.id, name: child.name, color })}
                  className={`h-8 w-8 rounded-full ${displayColor(child.color) === color ? "ring-2 ring-[var(--text)] ring-offset-2 ring-offset-[var(--surface-alt)]" : ""}`}
                  style={{ backgroundColor: color }}
                />
              ))}
            </div>
            {deleteTarget === child.id && (
              <div className="mt-3 flex items-center gap-2 rounded-xl bg-[#f3ddd3] px-3 py-2.5 text-sm text-[#7c2d1e]">
                <span className="flex-1 font-medium">{child.name}의 기록까지 모두 지울까요?</span>
                <button type="button" onClick={() => remove.mutate(child.id)} className="rounded-full bg-[#a03a2a] px-3.5 py-1.5 font-semibold text-white">
                  지우기
                </button>
                <button type="button" onClick={() => setDeleteTarget(null)} className="rounded-full bg-white px-3.5 py-1.5 font-semibold">
                  취소
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>

      <div className="mt-5 border-t border-[var(--border)] pt-4">
        <p className={labelClass}>아이 추가하기</p>
        <div className="flex gap-2">
          <input
            aria-label="새 아이 이름"
            {...FIELDS.addChild.name}
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="이름"
            className={`${inputClass} flex-1`}
          />
          <button
            type="button"
            onClick={() => {
              if (!newName.trim()) {
                setError("아이 이름을 입력해 주세요.");
                return;
              }
              setError("");
              add.mutate();
            }}
            disabled={add.isPending}
            className="flex shrink-0 items-center gap-1 rounded-xl bg-[var(--accent)] px-4 font-display text-lg text-[var(--on-accent)] disabled:opacity-60"
          >
            <Plus size={18} /> 추가
          </button>
        </div>
        <div className="mt-3 flex gap-2" role="radiogroup" aria-label="새 아이 색상">
          {CHILD_COLORS.map((color) => (
            <button
              key={color}
              type="button"
              role="radio"
              aria-checked={newColor === color}
              aria-label={`색상 ${color}`}
              onClick={() => setNewColor(color)}
              className={`h-8 w-8 rounded-full ${newColor === color ? "ring-2 ring-[var(--text)] ring-offset-2" : ""}`}
              style={{ backgroundColor: color }}
            />
          ))}
        </div>
      </div>
      {error && <p role="alert" className="mt-3 text-sm font-medium text-[#a03a2a]">{error}</p>}
    </Sheet>
  );
}
