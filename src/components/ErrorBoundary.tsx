import {Component, ErrorInfo, ReactNode} from 'react';
import {handleChunkError, isChunkLoadError, reloadIfReachable} from '../utils/chunkReload.ts';
import {errorBoundaryDetail} from '../utils/errorBoundaryCopy.ts';

interface Props {
    children: ReactNode;
}

interface State {
    hasError: boolean;
    error: Error | null;
}

class ErrorBoundary extends Component<Props, State> {
    constructor(props: Props) {
        super(props);
        this.state = {hasError: false, error: null};
    }

    static getDerivedStateFromError(error: Error): State {
        return {hasError: true, error};
    }

    componentDidCatch(error: Error, errorInfo: ErrorInfo) {
        console.error('ErrorBoundary caught:', error, errorInfo);
        // ak-glom (M5): a lazy page chunk that 404s after a deploy → reload once.
        handleChunkError(error);
    }

    render() {
        if (this.state.hasError) {
            return (
                <div style={{padding: '2rem', textAlign: 'center'}}>
                    <h2>Something went wrong.</h2>
                    {/* fkqi F48: generic copy, never the raw error text (it can carry
                        URLs, ids or data); the details go to the console above.
                        ak-cgxj P3-A5: the line still wraps on a phone. */}
                    <p style={{color: '#666', overflowWrap: 'anywhere'}}>{errorBoundaryDetail(this.state.error)}</p>
                    <button
                        onClick={() => this.setState({hasError: false, error: null})}
                        style={{
                            marginTop: '1rem',
                            padding: '0.5rem 1.5rem',
                            cursor: 'pointer',
                            borderRadius: '4px',
                            border: '1px solid #ccc',
                            background: '#f5f5f5',
                        }}
                    >
                        Try Again
                    </button>
                    {/* ak-glom (M5/m1): a chunk from an older deploy needs a full reload. */}
                    {isChunkLoadError(this.state.error) && (
                        <button
                            onClick={() => void reloadIfReachable()}
                            style={{marginTop: '1rem', marginLeft: '0.5rem', padding: '0.5rem 1.5rem', cursor: 'pointer', borderRadius: '4px'}}
                        >
                            Reload page
                        </button>
                    )}
                </div>
            );
        }

        return this.props.children;
    }
}

export default ErrorBoundary;
