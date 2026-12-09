import "./Faq.css";

const QUESTIONS = [
  ["Is PyCollab free?", "Yes. Sign up and start as many projects as you like, free."],
  [
    "Do I need to install Python?",
    "No. Python runs right in your browser, including programs that ask for input(). If you'd rather have a desktop app, there's one for Mac.",
  ],
  [
    "How do other people join my project?",
    "Send them the project's six-character share code or share link. They sign in, or make a free account, and they're editing with you. You can reset the code at any time and remove people from the project.",
  ],
  ["Does it work on school Chromebooks?", "Yes. Everything runs in the browser, so a Chromebook with Chrome is all a student needs."],
  [
    "Who can see my code?",
    "Only the people you share the project with. Projects stay private until you choose to make them public, which lets anyone view them and lists them in Explore.",
  ],
  [
    "What if someone breaks the code?",
    "Save named checkpoints of the whole project as you go. You can compare any checkpoint with the current code and restore it in one click.",
  ],
  [
    "Which robots does it support?",
    "LEGO® SPIKE Prime projects, in blocks or Python, and Pybricks projects. Hubs connect over Bluetooth or USB from Chrome or Edge.",
  ],
];

export default function Faq() {
  return (
    <div className="fq">
      {QUESTIONS.map(([question, answer]) => (
        <details key={question} className="fq-item">
          <summary>{question}</summary>
          <p>{answer}</p>
        </details>
      ))}
    </div>
  );
}
