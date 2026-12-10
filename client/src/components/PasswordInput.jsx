import { useState } from "react";
import { FiEye, FiEyeOff, FiLock } from "react-icons/fi";

// A password field with a show/hide toggle.
export default function PasswordInput({ id, value, onChange, autoComplete, placeholder, minLength }) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="input-wrap">
      <FiLock className="input-icon" />
      <input
        id={id}
        className="input input-with-action"
        type={visible ? "text" : "password"}
        value={value}
        onChange={onChange}
        autoComplete={autoComplete}
        placeholder={placeholder}
        minLength={minLength}
        required
      />
      <button
        type="button"
        className="input-action"
        onClick={() => setVisible((prev) => !prev)}
        aria-label={visible ? "Hide password" : "Show password"}
        aria-pressed={visible}
      >
        {visible ? <FiEyeOff size={16} /> : <FiEye size={16} />}
      </button>
    </div>
  );
}
