import { Component, type ReactNode } from 'react';

/** Catches a crash while drawing the app and offers a way on. A new address or a reload clears it. */
export class Guard extends Component<{ children: ReactNode; place: string; fallback: ReactNode }, { place: string | null }> {
  override state: { place: string | null } = { place: null };
  static getDerivedStateFromError() { return { place: '' }; }
  static getDerivedStateFromProps(p: { place: string }, s: { place: string | null }) {
    return s.place === '' ? { place: p.place } : s.place !== null && s.place !== p.place ? { place: null } : null;
  }
  override componentDidCatch(error: unknown) { console.error(error); }
  override render() { return this.state.place === null ? this.props.children : this.props.fallback; }
}
