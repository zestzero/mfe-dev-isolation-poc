import { Component, lazy, Suspense, type ReactNode } from "react";

const RemoteA = lazy(() => import("remote_a/Widget"));
const RemoteB = lazy(() => import("remote_b/Widget"));

type BoundaryProps = { name: string; children: ReactNode };
type BoundaryState = { error: Error | null };

class RemoteBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): BoundaryState {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <article className="card card-error" data-remote-error={this.props.name}>
          <h2>{this.props.name} failed to load</h2>
          <p>{this.state.error.message}</p>
        </article>
      );
    }
    return this.props.children;
  }
}

export function App() {
  const feature = import.meta.env.VITE_FEATURE_NAME;
  return (
    <main data-feature={feature}>
      <p className="eyebrow">Micro-frontend shell</p>
      <h1>{feature}</h1>
      <p className="lede">
        This checkout is the shell for {feature}. Catalog and cart below are remote
        modules. Their entry URLs come from this worktree&apos;s environment, so a
        second feature can run the same code on another domain.
      </p>
      <p className="host">
        Host <span data-host>{window.location.host}</span>
      </p>
      <div className="grid">
        <RemoteBoundary name="Remote A">
          <Suspense fallback={<p className="pending" data-loading="remote-a">Loading catalog remote…</p>}>
            <RemoteA />
          </Suspense>
        </RemoteBoundary>
        <RemoteBoundary name="Remote B">
          <Suspense fallback={<p className="pending" data-loading="remote-b">Loading cart remote…</p>}>
            <RemoteB />
          </Suspense>
        </RemoteBoundary>
      </div>
    </main>
  );
}
