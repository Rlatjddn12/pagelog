// 진짜 앱에만 필요한 화면: 첫 시작, 백업·복원, 책 조회 설정.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { BookOpen, Download, KeyRound, Share2, Upload, Users, X } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type ChangeEvent, type FormEvent, type ReactNode } from "react";
import { api } from "../client/src/api";
import { getAladinKey, setAladinKey } from "./lookup";
import { createBackup, parseBackup, type ParsedBackup } from "./store";
import { formatCode, inviteLink, joinFamily, leaveFamily, normalizeCode, startFamily, syncStatus } from "./sync";
import { PREVIEW } from "./preview";

const buttonClass =
  "flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-3 text-lg font-semibold text-[var(--on-accent)] disabled:opacity-60";
const useSync = () => useSyncExternalStore(syncStatus.subscribe, syncStatus.get);
const codeFromLink = () => normalizeCode(location.hash.startsWith("#family=") ? location.hash : "");

const inputClass =
  "w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-[var(--text)]";

export function Welcome() {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const add = useMutation({
    mutationFn: () => api.addChild({ name: name.trim(), color: "#a44a3f" }),
    onSuccess: () => {
      // 브라우저가 공간 정리를 할 때 기록을 지우지 않도록 요청한다.
      void navigator.storage?.persist?.();
      return queryClient.invalidateQueries({ queryKey: ["state"] });
    },
  });
  function submit(event: FormEvent) {
    event.preventDefault();
    if (name.trim()) add.mutate();
  }
  return (
    <main className="wood-panel flex min-h-dvh flex-col items-center justify-center px-6 py-10 text-[var(--on-deep)]">
      <div className="w-full max-w-sm">
        <BookOpen size={44} className="mx-auto text-[var(--brass-bright)]" />
        <h1 className="font-display mt-4 text-center text-5xl">페이지로그</h1>
        <p className="mt-3 text-center text-lg">책 뒤 바코드를 찍으면 책장에 꽂혀요</p>
        <div className="brass-rule my-7" aria-hidden />
        <form onSubmit={submit}>
          <label htmlFor="welcome-name" className="mb-2 block text-lg font-semibold">
            누구의 책장인가요?
          </label>
          <input
            id="welcome-name"
            value={name}
            maxLength={20}
            autoComplete="off"
            placeholder="이름이나 별명"
            onChange={(e) => setName(e.target.value)}
            className={inputClass}
          />
          <button type="submit" disabled={!name.trim() || add.isPending} className={`${buttonClass} mt-3`}>
            책장 만들기
          </button>
          {add.isError && (
            <p role="alert" className="mt-3 text-base">
              저장하지 못했어요. 비공개 브라우징이라면 일반 창에서 열어 주세요.
            </p>
          )}
        </form>
        <p className="mt-4 text-center text-base opacity-75">가족은 나중에 더 추가할 수 있어요</p>
        <div className="mt-8 rounded-2xl bg-black/25 p-4">
          <JoinFamily />
        </div>
        <div className="mt-4">
          <RestoreButton label="백업 파일로 이어서 쓰기" subtle />
        </div>
      </div>
    </main>
  );
}

/** 가족에게 받은 코드나 링크로 들어가기 */
function JoinFamily() {
  const [text, setText] = useState(() => {
    const code = codeFromLink();
    return code ? formatCode(code) : "";
  });
  const code = normalizeCode(text);
  const join = useMutation({
    mutationFn: (value: string) => joinFamily(value),
    onSuccess: () => history.replaceState(null, "", location.pathname),
  });
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (code) join.mutate(code);
      }}
    >
      <label htmlFor="family-code" className="mb-1.5 flex items-center gap-1.5 text-lg font-semibold">
        <Users size={17} /> 가족에게 받은 코드가 있나요?
      </label>
      <div className="flex gap-2">
        <input
          id="family-code"
          value={text}
          placeholder="ABCD-EFGH-…"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          onChange={(e) => {
            setText(e.target.value);
            join.reset();
          }}
          className={`${inputClass} min-w-0 flex-1`}
        />
        <button
          type="submit"
          disabled={!code || join.isPending}
          className="shrink-0 rounded-xl bg-[var(--brass)] px-4 text-lg font-semibold text-[#2a1a10] disabled:opacity-50"
        >
          {join.isPending ? "여는 중…" : "들어가기"}
        </button>
      </div>
      {join.isError && (
        <p role="alert" className="mt-2 text-base">
          {join.error.message === "not found"
            ? "그 코드의 가족 책장이 없어요. 코드를 다시 확인해 주세요."
            : "연결하지 못했어요. 인터넷을 확인하고 다시 눌러 주세요."}
        </p>
      )}
    </form>
  );
}

function FamilySection() {
  const status = useSync();
  const [note, setNote] = useState("");
  const [leaving, setLeaving] = useState(false);
  const start = useMutation({ mutationFn: startFamily });
  if (PREVIEW) {
    return (
      <Section title="가족과 함께 쓰기">
        <p className="mt-1 text-[var(--dim)]">배포한 앱에서 가족 책장을 만들고 초대 링크를 보낼 수 있어요.</p>
      </Section>
    );
  }
  if (!status.code) {
    return (
      <Section title="가족과 함께 쓰기">
        <p className="mb-3 mt-1 leading-relaxed text-[var(--dim)]">
          가족 책장을 만들면 가족 폰끼리 기록이 자동으로 맞춰져요. 이 기기의 기록은 그대로 들어가요.
        </p>
        <button type="button" disabled={start.isPending} onClick={() => start.mutate()} className={buttonClass}>
          <Users size={18} /> {start.isPending ? "만드는 중이에요…" : "가족 책장 만들기"}
        </button>
        {start.isError && <p role="alert" className="mt-2">만들지 못했어요. 인터넷을 확인하고 다시 눌러 주세요.</p>}
        <div className="mt-4">
          <JoinFamily />
        </div>
      </Section>
    );
  }
  const code = status.code;
  async function share() {
    const url = inviteLink(code);
    try {
      if (navigator.share) await navigator.share({ title: "페이지로그 가족 책장", url });
      else {
        await navigator.clipboard.writeText(url);
        setNote("초대 링크를 복사했어요. 가족에게 붙여넣어 보내 주세요.");
      }
    } catch (error) {
      if ((error as Error).name !== "AbortError") setNote("링크를 보내지 못했어요. 위의 코드를 직접 알려 주세요.");
    }
  }
  return (
    <Section title="가족 책장">
      <p className="mt-1 text-[var(--dim)]">가족 코드</p>
      <p data-testid="family-code" className="select-all text-2xl font-bold tracking-wide">{formatCode(code)}</p>
      <p className="mb-3 mt-1 leading-relaxed text-[var(--dim)]">
        코드를 아는 사람은 누구나 기록을 보고 고칠 수 있으니 가족에게만 보내 주세요.
      </p>
      <button type="button" onClick={() => void share()} className={buttonClass}>
        <Share2 size={18} /> 가족에게 초대 링크 보내기
      </button>
      {note && <p role="status" className="mt-2">{note}</p>}
      {leaving ? (
        <div className="mt-3 rounded-xl bg-[var(--surface-alt)] p-3">
          <p>
            이 기기만 연결이 끊겨요. 다시 들어오려면 위의 코드가 필요해요.
            {status.waiting > 0 && " 아직 가족에게 전하지 못한 기록은 이 기기에만 남아요."}
          </p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setLeaving(false)} className="rounded-lg border border-[var(--border)]">취소</button>
            <button type="button" onClick={() => void leaveFamily().then(() => setLeaving(false))} className="rounded-lg bg-[#a03a2a] font-semibold text-white">
              연결 끊기
            </button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => setLeaving(true)} className="mt-2 w-full underline underline-offset-4">
          이 기기 연결 끊기
        </button>
      )}
    </Section>
  );
}

function RestoreButton({ label, subtle = false }: { label: string; subtle?: boolean }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [parsed, setParsed] = useState<ParsedBackup | null>(null);
  const [error, setError] = useState("");

  async function pick(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setError("");
    setParsed(null);
    try {
      setParsed(await parseBackup(file));
    } catch {
      setError("페이지로그 백업 파일이 아니거나 파일이 손상됐어요. 지금 기록은 그대로예요.");
    }
  }
  async function restore() {
    try {
      await parsed?.restore();
      location.reload();
    } catch {
      setError("복원하지 못했어요. 지금 기록은 그대로예요.");
    }
  }
  return (
    <div>
      <input ref={inputRef} type="file" accept=".json,application/json" aria-label="백업 파일" className="hidden" onChange={pick} />
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        className={`flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-lg font-semibold ${subtle ? "underline underline-offset-4" : "border border-[var(--border)]"}`}
      >
        <Upload size={18} /> {label}
      </button>
      {parsed && (
        <div className="mt-3 rounded-xl bg-[var(--surface-alt)] p-4 text-base text-[var(--text)]">
          <p>
            {parsed.people.join(", ") || "이름 없음"}의 기록 {parsed.records}권을 불러올까요?
          </p>
          <p className="mt-1 font-semibold">지금 이 기기에 있는 기록은 이 파일의 내용으로 바뀌어요.</p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setParsed(null)} className="rounded-lg border border-[var(--border)] py-2">
              취소
            </button>
            <button type="button" onClick={() => void restore()} className="rounded-lg bg-[var(--accent)] py-2 font-semibold text-[var(--on-accent)]">
              불러오기
            </button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="mt-3 text-base">{error}</p>}
    </div>
  );
}

export function AppMenu() {
  const status = useSync();
  // 이미 쓰던 기기에서 초대 링크를 열면 들어가기 화면을 바로 보여준다.
  const [open, setOpen] = useState(() => codeFromLink() !== null);
  return (
    <>
      <footer className="mx-auto -mt-20 max-w-3xl px-4 pb-[calc(2rem+env(safe-area-inset-bottom))] text-center text-base text-[var(--dim)]">
        <p role={status.state === "error" ? "alert" : undefined}>
          {!status.code
            ? "기록은 이 기기에만 저장돼요"
            : status.state === "error"
              ? status.message
              : status.state === "offline"
                ? `인터넷이 연결되면 가족과 맞출게요${status.waiting > 0 ? ` (기다리는 변경 ${status.waiting}개)` : ""}`
                : status.state === "syncing"
                  ? "가족 책장에 전하는 중이에요…"
                  : "가족 책장과 맞춰졌어요"}
        </p>
        <button type="button" onClick={() => setOpen(true)} className="mt-1 px-3 font-semibold text-[var(--text)] underline underline-offset-4">
          백업과 설정
        </button>
      </footer>
      {open && <SettingsDialog onClose={() => setOpen(false)} />}
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-6">
      <h3 className="font-display text-xl">{title}</h3>
      {children}
    </section>
  );
}

function SettingsDialog({ onClose }: { onClose: () => void }) {
  const sync = useSync();
  const ref = useRef<HTMLDialogElement>(null);
  const [key, setKey] = useState(getAladinKey);
  const [message, setMessage] = useState("");
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const backup = useMutation({
    mutationFn: createBackup,
    onSuccess: (blob) => {
      const now = new Date();
      const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `페이지로그-백업-${day}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    },
  });

  return (
    <dialog
      ref={ref}
      aria-labelledby="settings-title"
      onClose={onClose}
      className="m-auto max-h-[88dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-2xl bg-[var(--bg)] p-5 text-base text-[var(--text)] backdrop:bg-black/60"
    >
      <div className="flex items-center justify-between">
        <h2 id="settings-title" className="font-display text-2xl">백업과 설정</h2>
        <button type="button" aria-label="닫기" onClick={() => ref.current?.close()} className="flex h-10 w-10 items-center justify-center">
          <X size={22} />
        </button>
      </div>

      <FamilySection />

      <Section title="기록 백업">
        <p className="mb-3 mt-1 leading-relaxed text-[var(--dim)]">
          {sync.code
            ? "만약을 위해 가끔 파일로도 저장해 두세요. 불러오기는 가족 기록을 덮어쓰지 않도록 연결을 끊은 뒤에만 할 수 있어요."
            : "브라우저 데이터를 지우거나 폰을 바꾸면 기록이 사라져요. 가끔 파일로 저장해 두세요."}
        </p>
        <button type="button" disabled={backup.isPending} onClick={() => backup.mutate()} className={buttonClass}>
          <Download size={18} /> 백업 파일 저장
        </button>
        {backup.isError && <p role="alert" className="mt-2">백업 파일을 만들지 못했어요.</p>}
        {!sync.code && (
          <div className="mt-2">
            <RestoreButton label="백업 파일 불러오기" />
          </div>
        )}
      </Section>

      <Section title="한글책 정보 자동으로 채우기">
        <p className="mb-3 mt-1 leading-relaxed text-[var(--dim)]">
          알라딘 Open API 키(TTBKey)를 넣으면 제목·저자·쪽수까지 채워져요. 키는 이 기기에만 저장되고
          백업 파일에는 들어가지 않아요.{" "}
          <a href="https://www.aladin.co.kr/ttb/wblog_manage.aspx" target="_blank" rel="noreferrer" className="font-semibold text-[var(--text)] underline">
            알라딘에서 키 받기
          </a>
        </p>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setAladinKey(key.trim());
            setMessage(key.trim() ? "저장했어요. 다음 바코드부터 알라딘에서 찾아요." : "키를 지웠어요.");
          }}
        >
          <label htmlFor="aladin-key" className="mb-1 flex items-center gap-1.5 font-semibold">
            <KeyRound size={15} /> 알라딘 키
          </label>
          <div className="flex gap-2">
            <input
              id="aladin-key"
              value={key}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              onChange={(e) => setKey(e.target.value)}
              className={`${inputClass} min-w-0 flex-1`}
            />
            <button type="submit" className="shrink-0 rounded-xl bg-[var(--accent)] px-4 font-semibold text-[var(--on-accent)]">
              저장
            </button>
          </div>
        </form>
        {message && <p role="status" className="mt-2">{message}</p>}
      </Section>

      <Section title="홈 화면에 추가">
        <p className="mt-1 leading-relaxed text-[var(--dim)]">
          아이폰은 Safari 공유 버튼, 안드로이드는 Chrome 메뉴에서 ‘홈 화면에 추가’를 누르면 앱처럼 열려요.
          아이폰에서는 홈 화면 앱과 Safari가 따로 저장되니, 홈 화면 앱을 연 다음 가족 코드를 넣어 주세요.
        </p>
      </Section>
    </dialog>
  );
}
