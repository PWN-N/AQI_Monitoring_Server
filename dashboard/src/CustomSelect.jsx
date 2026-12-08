import { useEffect, useId, useRef, useState } from "react";
import "./CustomSelect.css";

export default function CustomSelect({
  id,
  value,
  onChange,
  options = [],
  placeholder = "Select an option",
  disabled = false,
  className = "",
  ariaLabel,
}) {
  const generatedId = useId();
  const rootRef = useRef(null);
  const buttonRef = useRef(null);
  const optionRefs = useRef([]);

  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  const listboxId = `${id || generatedId}-listbox`;

  const selectedIndex = options.findIndex(
    (option) => String(option.value) === String(value)
  );

  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : null;

  useEffect(() => {
    function handlePointerDown(event) {
      if (
        rootRef.current &&
        !rootRef.current.contains(event.target)
      ) {
        setOpen(false);
      }
    }

    function handleEscape(event) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown);
    document.addEventListener("keydown", handleEscape);

    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
      document.removeEventListener("keydown", handleEscape);
    };
  }, []);

  useEffect(() => {
    if (open && activeIndex >= 0) {
      optionRefs.current[activeIndex]?.scrollIntoView({
        block: "nearest",
      });
    }
  }, [open, activeIndex]);

  function openMenu(index = selectedIndex >= 0 ? selectedIndex : 0) {
    if (disabled || options.length === 0) return;

    setActiveIndex(
      Math.max(0, Math.min(index, options.length - 1))
    );

    setOpen(true);
  }

  function choose(option) {
    onChange?.({ target: { value: option.value } });
    setOpen(false);
    buttonRef.current?.focus();
  }

  function handleKeyDown(event) {
    if (disabled) return;

    if (["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) {
      event.preventDefault();
    }

    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) {
        openMenu();
      }
      return;
    }

    if (event.key === "ArrowDown") {
      setActiveIndex((current) =>
        Math.min(current + 1, options.length - 1)
      );
    } else if (event.key === "ArrowUp") {
      setActiveIndex((current) =>
        Math.max(current - 1, 0)
      );
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setActiveIndex(options.length - 1);
    } else if (event.key === "Enter" || event.key === " ") {
      if (options[activeIndex]) {
        choose(options[activeIndex]);
      }
    }
  }

  return (
    <div
      ref={rootRef}
      className={`custom-select ${open ? "is-open" : ""} ${
        disabled ? "is-disabled" : ""
      } ${className}`.trim()}
    >
      <button
        ref={buttonRef}
        id={id}
        type="button"
        className="custom-select-trigger"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={handleKeyDown}
      >
        <span className={!selectedOption ? "custom-select-placeholder" : ""}>
          {selectedOption?.label ?? placeholder}
        </span>

        <svg
          className="custom-select-chevron"
          viewBox="0 0 20 20"
          aria-hidden="true"
        >
          <path
            d="m5 7.5 5 5 5-5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>

      {open && (
        <div
          className="custom-select-menu"
          role="listbox"
          id={listboxId}
          aria-labelledby={id}
        >
          {options.map((option, index) => {
            const isSelected =
              String(option.value) === String(value);

            const isActive = index === activeIndex;

            return (
              <button
                ref={(node) => (optionRefs.current[index] = node)}
                key={String(option.value)}
                type="button"
                role="option"
                aria-selected={isSelected}
                className={`custom-select-option ${
                  isActive ? "is-active" : ""
                } ${isSelected ? "is-selected" : ""}`.trim()}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => choose(option)}
              >
                <span>{option.label}</span>

                {isSelected && (
                  <span className="custom-select-check" aria-hidden="true">
                    ✓
                  </span>
                )}
              </button>
            );
          })}

          {options.length === 0 && (
            <div className="custom-select-empty">
              No options available
            </div>
          )}
        </div>
      )}
    </div>
  );
}