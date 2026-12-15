import type { AssistantAnswer } from "./chat";

const PRIORITY_LABEL: Record<AssistantAnswer["nextSteps"][number]["priority"], string> = { now: "Now", today: "Today", soon: "Soon" };

/**
 * Stage 27: the clickable part of an assistant answer — concrete next steps (page + link + urgency) and blockers. The links are
 * already validated against an internal allow-list on the server, so they only ever point inside the application.
 */
export function AssistantNextSteps({ answer }: { answer: AssistantAnswer }) {
  if (answer.nextSteps.length === 0 && answer.blockers.length === 0) return null;
  return (
    <>
      {answer.nextSteps.length > 0 && (
        <div className="chat-steps">
          <p className="chat-steps-title">Next steps</p>
          <ol>
            {answer.nextSteps.map((step, index) => (
              <li key={`${step.href}-${index}`} className={`chat-step chat-step-${step.priority}`}>
                <span className="chat-step-priority">{PRIORITY_LABEL[step.priority]}</span>
                <a className="chat-step-link" href={step.href}>{step.label}</a>
                <span className="chat-step-where">{step.where}</span>
                {step.dueHint ? <span className="chat-step-due">{step.dueHint}</span> : null}
              </li>
            ))}
          </ol>
        </div>
      )}
      {answer.blockers.length > 0 && (
        <div className="chat-blockers">
          <p className="chat-blockers-title">Before you can proceed</p>
          <ul>{answer.blockers.map((blocker, index) => <li key={index}>{blocker}</li>)}</ul>
        </div>
      )}
    </>
  );
}
