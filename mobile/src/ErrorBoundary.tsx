import React from 'react';
import { recordCrash } from './crashlog';
import { Fault } from './Fault';

type Props = { children: React.ReactNode };
type State = { error: Error | null };

/**
 * Catches render-time faults.
 *
 * The global ErrorUtils handler records an error but does not stop React from
 * unmounting the tree, so a render fault still leaves a blank or vanished app.
 * A boundary is the only thing that keeps something on screen, which is the
 * difference between a bug that can be reported and one that can only be
 * described as "it closed itself".
 */
export class ErrorBoundary extends React.Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error) {
    // Persisted as well as shown, so it survives a restart.
    void recordCrash(error, false);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <Fault
        title="Something broke on this screen"
        about={['The rest of the app is still running. This is the fault, verbatim.']}
        trace={[error.message, (error.stack ?? '').slice(0, 2000)]}
        action={{ label: 'Try again', onPress: () => this.setState({ error: null }) }}
      />
    );
  }
}
