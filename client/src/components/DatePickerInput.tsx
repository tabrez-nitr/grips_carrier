"use client";

import React, { forwardRef, useEffect, useMemo, useRef, useState } from "react";
import { Calendar, ChevronLeft, ChevronRight, X } from "lucide-react";
import { formatDisplayDate, todayKolkataISO } from "@/lib/dates";

interface DatePickerInputProps {
  id: string;
  value: string; // ISO YYYY-MM-DD or ""
  onChange: (iso: string) => void;
  min?: string;
  max?: string;
  required?: boolean;
  clearable?: boolean;
  placeholder?: string;
  hasError?: boolean;
  className?: string;
}

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function parseIsoParts(iso: string): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  return { year: Number(m[1]), month: Number(m[2]) - 1, day: Number(m[3]) };
}

function toIso(year: number, month0: number, day: number): string {
  return `${year}-${String(month0 + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export const DatePickerInput = forwardRef<HTMLButtonElement, DatePickerInputProps>(
  function DatePickerInput(
    {
      id,
      value,
      onChange,
      min,
      max,
      required = false,
      clearable = true,
      placeholder = "DD/MM/YYYY",
      hasError = false,
      className = "",
    },
    ref
  ) {
    const todayIso = useMemo(() => todayKolkataISO(), []);
    const containerRef = useRef<HTMLDivElement>(null);
    const [open, setOpen] = useState(false);

    const initialView = useMemo(() => {
      const parsed = parseIsoParts(value) ?? parseIsoParts(todayIso);
      return parsed
        ? { year: parsed.year, month: parsed.month }
        : { year: new Date().getFullYear(), month: new Date().getMonth() };
    }, [value, todayIso]);

    const [viewYear, setViewYear] = useState(initialView.year);
    const [viewMonth, setViewMonth] = useState(initialView.month);

    useEffect(() => {
      if (open) {
        const parsed = parseIsoParts(value) ?? parseIsoParts(todayIso);
        if (parsed) {
          setViewYear(parsed.year);
          setViewMonth(parsed.month);
        }
      }
    }, [open, value, todayIso]);

    useEffect(() => {
      if (!open) return;
      function handleOutside(e: MouseEvent) {
        if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
          setOpen(false);
        }
      }
      function handleEscape(e: KeyboardEvent) {
        if (e.key === "Escape") setOpen(false);
      }
      document.addEventListener("mousedown", handleOutside);
      window.addEventListener("keydown", handleEscape);
      return () => {
        document.removeEventListener("mousedown", handleOutside);
        window.removeEventListener("keydown", handleEscape);
      };
    }, [open]);

    function prevMonth() {
      if (viewMonth === 0) {
        setViewMonth(11);
        setViewYear((y) => y - 1);
      } else {
        setViewMonth((m) => m - 1);
      }
    }

    function nextMonth() {
      if (viewMonth === 11) {
        setViewMonth(0);
        setViewYear((y) => y + 1);
      } else {
        setViewMonth((m) => m + 1);
      }
    }

    const daysInMonth = new Date(Date.UTC(viewYear, viewMonth + 1, 0)).getUTCDate();
    const firstWeekday = new Date(Date.UTC(viewYear, viewMonth, 1)).getUTCDay();

    const cells: Array<{ day: number; iso: string } | null> = [];
    for (let i = 0; i < firstWeekday; i++) {
      cells.push(null);
    }
    for (let day = 1; day <= daysInMonth; day++) {
      cells.push({ day, iso: toIso(viewYear, viewMonth, day) });
    }

    const isTodayDisabled =
      Boolean(min && todayIso < min) || Boolean(max && todayIso > max);

    return (
      <div ref={containerRef} className={`relative ${open ? "z-[100]" : ""} ${className}`}>
        <div className="relative flex items-center">
          <button
            ref={ref}
            id={id}
            type="button"
            onClick={() => setOpen((prev) => !prev)}
            aria-expanded={open}
            aria-haspopup="dialog"
            aria-invalid={hasError}
            className={`input-control flex items-center justify-between gap-2 text-left tabular-nums ${
              clearable && value ? "pr-14" : "pr-9"
            } ${hasError ? "border-[#dc2626]" : ""}`}
          >
            <span className={value ? "text-[#111827]" : "text-[#6b7280]"}>
              {value ? formatDisplayDate(value) : placeholder}
            </span>
          </button>

          {clearable && value && !required && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onChange("");
                setOpen(false);
              }}
              aria-label="Clear date"
              className="absolute right-8 top-1/2 -translate-y-1/2 p-1 rounded text-[#6b7280] hover:text-[#111827] hover:bg-[#f3f4f6]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={() => setOpen((prev) => !prev)}
            tabIndex={-1}
            aria-hidden="true"
            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded text-[#525866] hover:text-[#111827]"
          >
            <Calendar className="w-4 h-4" />
          </button>
        </div>

        {open && (
          <div
            role="dialog"
            aria-label="Choose date"
            className="animate-modal-in absolute left-0 z-[100] mt-1.5 w-[280px] bg-white border border-[#e5e7eb] rounded-xl shadow-xl p-3 origin-top-left"
          >
            {/* Month / Year header */}
            <div className="flex items-center justify-between gap-1 mb-2.5">
              <button
                type="button"
                onClick={prevMonth}
                aria-label="Previous month"
                className="p-1.5 rounded-md text-[#4b5563] hover:text-[#111827] hover:bg-[#f3f4f6]"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              <span className="text-sm font-semibold text-[#111827]">
                {MONTHS[viewMonth]} {viewYear}
              </span>

              <button
                type="button"
                onClick={nextMonth}
                aria-label="Next month"
                className="p-1.5 rounded-md text-[#4b5563] hover:text-[#111827] hover:bg-[#f3f4f6]"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            {/* Weekday headers */}
            <div className="grid grid-cols-7 gap-0.5 mb-1">
              {WEEKDAYS.map((wd) => (
                <div
                  key={wd}
                  className="text-center text-[11px] font-semibold text-[#6b7280] py-1"
                >
                  {wd}
                </div>
              ))}
            </div>

            {/* Day grid */}
            <div className="grid grid-cols-7 gap-0.5">
              {cells.map((cell, idx) => {
                if (!cell) {
                  return <div key={`empty-${idx}`} className="h-8" />;
                }
                const isSelected = cell.iso === value;
                const isToday = cell.iso === todayIso;
                const isDisabled =
                  Boolean(min && cell.iso < min) || Boolean(max && cell.iso > max);

                return (
                  <button
                    key={cell.iso}
                    type="button"
                    disabled={isDisabled}
                    onClick={() => {
                      onChange(cell.iso);
                      setOpen(false);
                    }}
                    className={`h-8 w-full rounded-md text-xs tabular-nums transition-colors ${
                      isSelected
                        ? "bg-[#f57c1f] text-white font-semibold"
                        : isDisabled
                          ? "text-[#d1d5db] cursor-not-allowed"
                          : isToday
                            ? "border border-[#f57c1f] text-[#111827] font-semibold hover:bg-[#fff7ed]"
                            : "text-[#111827] hover:bg-[#f3f4f6]"
                    }`}
                  >
                    {cell.day}
                  </button>
                );
              })}
            </div>

            {/* Footer */}
            <div className="mt-2.5 pt-2 border-t border-[#e5e7eb] flex items-center justify-between">
              <button
                type="button"
                disabled={isTodayDisabled}
                onClick={() => {
                  onChange(todayIso);
                  setOpen(false);
                }}
                className="text-xs font-medium text-[#2563eb] hover:text-[#1d4ed8] disabled:opacity-40"
              >
                Today
              </button>

              {clearable && !required && value && (
                <button
                  type="button"
                  onClick={() => {
                    onChange("");
                    setOpen(false);
                  }}
                  className="text-xs font-medium text-[#4b5563] hover:text-[#111827]"
                >
                  Clear
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    );
  }
);
