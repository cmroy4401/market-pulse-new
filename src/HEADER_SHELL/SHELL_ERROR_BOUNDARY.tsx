// src/HEADER_SHELL/SHELL_ERROR_BOUNDARY.tsx
/**
 * ============================================================================
 * FILE: src/HEADER_SHELL/SHELL_ERROR_BOUNDARY.tsx — STEP 04 (FILE 18/20)
 * ROUTE-SCOPED CLASS ERROR BOUNDARY FOR APP SHELL CONTENT
 * ============================================================================
 *
 * Single Responsibility:
 *   Isolate runtime rendering errors inside `<main>` so a crash in one tab
 *   never takes down `APP_HEADER`, navigation rails, or live feed banners:
 *     - Captures errors via `getDerivedStateFromError` and logs sanitized
 *       diagnostics via `componentDidCatch` without exposing raw stack traces
 *       in the production UI.
 *     - Resets boundary state cleanly on "Reload Tab" button click or when
 *       the caller supplies a new `resetKey` (e.g. route pathname).
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `React.Component` + `AlertTriangleIcon`, `Button`,
 *              `RefreshIcon` from `../SHARED_LIB`.
 *   - Exports: `SHELL_ERROR_BOUNDARY` (named), `ShellErrorBoundaryProps`.
 *   - State:   Class error state `{ hasError, errorMessage }`.
 *
 * Connected Modules:
 *   - Consumed by: `APP_SHELL.tsx` (19/20) and `index.ts` (20/20).
 *   - Paired with: `HEADER_SHELL.css` (1/20).
 * ============================================================================
 */

import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangleIcon, Button, RefreshIcon } from "../SHARED_LIB";

export interface ShellErrorBoundaryProps {
  readonly children: ReactNode;
  readonly resetKey?: string;
  readonly onReset?: () => void;
}

interface ShellErrorBoundaryState {
  readonly hasError: boolean;
  readonly errorMessage: string;
}

const INITIAL_STATE: ShellErrorBoundaryState = {
  hasError: false,
  errorMessage: "",
};

/**
 * Route-scoped React error boundary protecting the persistent shell chrome.
 */
export class SHELL_ERROR_BOUNDARY extends Component<
  ShellErrorBoundaryProps,
  ShellErrorBoundaryState
> {
  public override state: ShellErrorBoundaryState = INITIAL_STATE;

  public static getDerivedStateFromError(
    error: unknown,
  ): ShellErrorBoundaryState {
    const message =
      error instanceof Error && error.message.trim()
        ? error.message.trim()
        : "Unexpected rendering error in this view.";
    return {
      hasError: true,
      errorMessage: message,
    };
  }

  public override componentDidCatch(error: unknown, info: ErrorInfo): void {
    if (typeof console !== "undefined" && typeof console.error === "function") {
      console.error("[SHELL_ERROR_BOUNDARY]", error, info.componentStack);
    }
  }

  public override componentDidUpdate(
    prevProps: ShellErrorBoundaryProps,
  ): void {
    if (
      this.state.hasError &&
      prevProps.resetKey !== this.props.resetKey
    ) {
      this.setState(INITIAL_STATE);
    }
  }

  private handleReloadTab = (): void => {
    this.setState(INITIAL_STATE);
    this.props.onReset?.();
  };

  public override render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        role="alert"
        aria-live="assertive"
        className="sp-error-boundary"
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            fontWeight: 700,
            fontSize: 14,
          }}
        >
          <AlertTriangleIcon size={16} />
          <span>View failed to render</span>
        </div>

        <p
          style={{
            margin: 0,
            fontSize: 12,
            color: "var(--text-muted)",
            maxWidth: "68ch",
          }}
        >
          {this.state.errorMessage}
        </p>

        <Button
          size="sm"
          variant="secondary"
          onClick={this.handleReloadTab}
        >
          <RefreshIcon size={14} />
          <span>Reload Tab</span>
        </Button>
      </div>
    );
  }
}
