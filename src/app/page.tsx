/**
 * Landing page (public). Static: the header shows the sign-in links or the role's navigation; the server decides what each user may open.
 * Stage 15: an Ethiopian-inspired front page. The artwork is inline SVG (the Content-Security-Policy allows no external assets).
 * "እንኳን ደህና መጡ" is Amharic for "Welcome".
 */
const FEATURES = [
  { icon: "⚖️", title: "Fair, traceable evaluation", text: "Committee scoring against published criteria, conflict-of-interest declarations and a full audit trail for every decision." },
  { icon: "🤝", title: "Broker-centred workflow", text: "Brokers run tenders end to end: publishing, supplier bids, committee set-up, awards and contract follow-up in one place." },
  { icon: "🧭", title: "AI that advises, never decides", text: "Local AI summarises bids and answers follow-up questions with cited sources. People make every award decision." },
  { icon: "📈", title: "Contracts and reports", text: "Milestones, amendments, supplier performance and clear dashboards with CSV exports for public accountability." },
];
const STEPS = [
  { title: "Publish", text: "A broker creates and publishes the tender." },
  { title: "Bid", text: "Verified suppliers submit bids and documents before the deadline." },
  { title: "Evaluate", text: "The committee scores bids; AI gives sourced recommendations." },
  { title: "Award and administer", text: "An authorised approver awards; the contract is tracked to completion." },
];

function CrossArt() {
  return (
    <svg viewBox="0 0 300 300" role="img" aria-label="Decorative Ethiopian-style cross ornament">
      <defs>
        <radialGradient id="g" cx="50%" cy="50%" r="50%"><stop offset="0" stopColor="#fff3c4" /><stop offset="1" stopColor="#f2b705" /></radialGradient>
      </defs>
      <circle cx="150" cy="150" r="140" fill="none" stroke="#f2b705" strokeOpacity=".55" strokeWidth="2" strokeDasharray="3 7" />
      <g className="cross-spin">
        <g fill="url(#g)" stroke="#8a5a00" strokeWidth="2" strokeLinejoin="round">
          <path d="M150 14 178 58 150 102 122 58Z" /><path d="M150 198 178 242 150 286 122 242Z" />
          <path d="M14 150 58 122 102 150 58 178Z" /><path d="M198 150 242 122 286 150 242 178Z" />
        </g>
        <g fill="#c1272d" stroke="#8a1c20" strokeWidth="1.5">
          <circle cx="150" cy="40" r="9" /><circle cx="150" cy="260" r="9" /><circle cx="40" cy="150" r="9" /><circle cx="260" cy="150" r="9" />
        </g>
      </g>
      <g stroke="#8a5a00" strokeWidth="2" strokeLinejoin="round">
        <path d="M150 96 204 150 150 204 96 150Z" fill="#0b6b43" />
        <path d="M150 118 182 150 150 182 118 150Z" fill="#f2b705" />
        <circle cx="150" cy="150" r="12" fill="#c1272d" />
      </g>
    </svg>
  );
}

export default function HomePage() {
  return (
    <div className="landing">
      <section className="hero" aria-labelledby="hero-title">
        <div className="hero-inner">
          <div>
            <p className="hero-welcome" lang="am">እንኳን ደህና መጡ · Welcome</p>
            <h1 id="hero-title">Procurement System</h1>
            <p className="hero-lead">AI-assisted, broker-centric procurement evaluation and contract administration for public organizations. Open, fair and accountable from tender to final delivery.</p>
            <div className="hero-cta">
              <a className="cta cta-gold" href="/login">Sign in</a>
              <a className="cta cta-ghost" href="/register">Register as a supplier</a>
              <a className="cta cta-ghost" href="/public">Public tenders</a>
            </div>
            <p className="hero-quiet"><a href="/dashboard">Go to your dashboard</a></p>
          </div>
          <div className="hero-art" aria-hidden="true"><CrossArt /></div>
        </div>
      </section>

      <p className="trust" role="note">
        <strong>People decide.</strong>
        <span>AI results are recommendations for authorized human reviewers; final procurement decisions are always made by people.</span>
      </p>

      <h2 className="section-title">Everything a public tender needs</h2>
      <p className="section-sub">One system for brokers, suppliers, evaluation committees and administrators, each seeing only what their role allows.</p>
      <div className="features">
        {FEATURES.map((f) => (
          <article key={f.title} className="feature">
            <div className="icon" aria-hidden="true">{f.icon}</div>
            <h3>{f.title}</h3>
            <p>{f.text}</p>
          </article>
        ))}
      </div>

      <h2 className="section-title">How a tender moves</h2>
      <p className="section-sub">Four steps, each recorded.</p>
      <ol className="steps">
        {STEPS.map((s) => <li key={s.title}><strong>{s.title}</strong><span>{s.text}</span></li>)}
      </ol>

      <div className="footer-band" aria-hidden="true" />
      <p className="site-foot">Built for transparent public procurement.</p>
    </div>
  );
}
