import React, {createContext, useState, useContext, ReactNode} from 'react';

// Define the interface for the context state
export interface MessagePayload {
    message: string;
    /** "success" | "error" | "warning" | "info" (anything else → info). */
    type: string;
    /** ak-7n5n: optional Undo action shown in the toast (design Files toast). */
    onUndo?: () => void;
    /** Label for the undo button (default "Undo"). */
    undoLabel?: string;
    /**
     * ak-woby (yr1w G3): toasts with the same group merge into one while it
     * is visible; `groupLabel` is what's added (e.g. "PPF"), and the shown
     * message is rebuilt from all labels (utils/loadFailureToast).
     */
    group?: string;
    groupLabel?: string;
}

interface MessageContextProp {
    payload: MessagePayload;
    setPayload: React.Dispatch<React.SetStateAction<MessagePayload>>;
}

// Create a context with a default value
const MessageContext = createContext<MessageContextProp | undefined>(undefined);

// Create a provider component
interface MessageProviderProps {
    children: ReactNode;
}

const MessageProvider: React.FC<MessageProviderProps> = ({children}) => {
    const [payload, setPayload] = useState<MessagePayload>({
        message: '',
        type: '',
    });

    return (
        <MessageContext.Provider value={{payload, setPayload}}>
            {children}
        </MessageContext.Provider>
    );
};

// Create a custom hook to consume the context
const useMessage = (): MessageContextProp => {
    const context = useContext(MessageContext);
    if (!context) {
        throw new Error('useMessage must be used within a MessageProvider');
    }
    return context;
};

export {MessageProvider, useMessage};
