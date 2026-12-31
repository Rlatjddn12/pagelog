const CONFETTI = ["#c9a44e", "#a44a3f", "#3e6b5a", "#f0a04b", "#46586e"];

/** 종이 조각 날리기. 장식이라 화면 읽기 프로그램에는 숨긴다. */
export function Confetti() {
  return (
    <div className="pointer-events-none fixed inset-0 z-[90] overflow-hidden" aria-hidden>
      {Array.from({ length: 36 }, (_, i) => (
        <span
          key={i}
          className="confetti"
          style={{
            left: `${(i * 37) % 100}%`,
            backgroundColor: CONFETTI[i % CONFETTI.length],
            animationDelay: `${(i % 9) * 0.08}s`,
            animationDuration: `${1.8 + (i % 5) * 0.25}s`,
          }}
        />
      ))}
    </div>
  );
}
