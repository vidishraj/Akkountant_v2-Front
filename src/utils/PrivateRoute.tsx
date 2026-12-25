import {Navigate, useLocation} from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { ReactNode } from 'react';
import AppLoading from '../components/AppLoading/AppLoading';

interface PrivateRouteProps {
    children: ReactNode;
}

const PrivateRoute = (props: PrivateRouteProps) => {
    const { currentUser, loading } = useAuth();
    const location = useLocation();

    // ak-woby (yr1w G4): the app's own loading screen, not a bare "Loading..."
    // on a hard-coded background.
    if (loading) {
        return <AppLoading/>;
    }

    if (!currentUser) {
        const returnUrl = encodeURIComponent(location.pathname + location.search);
        return <Navigate to={`/login?returnUrl=${returnUrl}`} replace />;
    }

    return props.children;
};

export default PrivateRoute;
