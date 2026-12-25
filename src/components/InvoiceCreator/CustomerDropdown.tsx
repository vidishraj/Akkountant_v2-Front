import React, { useState, useEffect, useRef, useCallback, useId } from 'react';
import { Customer } from '../../utils/interfaces';
import { fetchCustomers } from '../../services/freelanceService';
import styles from './CustomerDropdown.module.scss';
import { customerLabel } from '../../utils/customerLabel';

// Debounce hook
const useDebounce = (value: string, delay: number) => {
    const [debouncedValue, setDebouncedValue] = useState(value);

    useEffect(() => {
        const handler = setTimeout(() => {
            setDebouncedValue(value);
        }, delay);

        return () => {
            clearTimeout(handler);
        };
    }, [value, delay]);

    return debouncedValue;
};

interface CustomerDropdownProps {
    value: string;
    onChange: (customerId: string, customer?: Customer) => void;
    className?: string;
    disabled?: boolean;
}

const CustomerDropdown: React.FC<CustomerDropdownProps> = ({
    value,
    onChange,
    className = '',
    disabled = false
}) => {
    const [customers, setCustomers] = useState<Customer[]>([]);
    const [loading, setLoading] = useState(false);
    const [hasMore, setHasMore] = useState(true);
    const [page, setPage] = useState(1);
    const [searchTerm, setSearchTerm] = useState('');
    const [isOpen, setIsOpen] = useState(false);
    const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
    
    const dropdownRef = useRef<HTMLDivElement>(null);
    const listRef = useRef<HTMLDivElement>(null);
    const searchInputRef = useRef<HTMLInputElement>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
    // ak-adlq (5pas): keyboard + screen-reader use (ARIA combobox + listbox).
    const listId = useId();
    const [activeIndex, setActiveIndex] = useState(-1);
    const optionId = (i: number) => `${listId}-opt-${i}`;
    const observer = useRef<IntersectionObserver | null>(null);

    const ITEMS_PER_PAGE = 20;
    const debouncedSearchTerm = useDebounce(searchTerm, 300);

    // Load initial customers
    useEffect(() => {
        loadCustomers(1, true);
    }, []);

    // Handle search with debounce
    useEffect(() => {
        if (debouncedSearchTerm !== searchTerm) return; // Only proceed if debounced value matches current search term
        
        // Reset pagination and load customers with search
        setPage(1);
        setHasMore(true);
        loadCustomers(1, true, debouncedSearchTerm);
    }, [debouncedSearchTerm]);

    // Update selected customer when value changes
    useEffect(() => {
        if (value) {
            const customer = customers.find(c => c.id === value);
            setSelectedCustomer(customer || null);
        } else {
            setSelectedCustomer(null);
        }
    }, [value, customers]);

    // Handle clicks outside dropdown
    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
                setIsOpen(false);
            }
        };

        if (isOpen) {
            document.addEventListener('mousedown', handleClickOutside);
        }

        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
        };
    }, [isOpen]);

    const loadCustomers = async (pageNum: number, reset = false, search = '') => {
        if (loading) return;

        try {
            setLoading(true);
            const response = await fetchCustomers(pageNum, ITEMS_PER_PAGE, search);
            
            if (reset) {
                setCustomers(response.customers);
            } else {
                setCustomers(prev => [...prev, ...response.customers]);
            }
            
            setHasMore(response.customers.length === ITEMS_PER_PAGE);
            setPage(pageNum);
        } catch (error) {
            console.error('Error loading customers:', error);
        } finally {
            setLoading(false);
        }
    };

    // Infinite scroll callback
    const lastCustomerElementRef = useCallback((node: HTMLDivElement | null) => {
        if (loading) return;
        if (observer.current) observer.current.disconnect();
        
        observer.current = new IntersectionObserver(entries => {
            if (entries[0].isIntersecting && hasMore) {
                loadCustomers(page + 1, false, debouncedSearchTerm);
            }
        });
        
        if (node) observer.current.observe(node);
    }, [loading, hasMore, page, debouncedSearchTerm]);

    const handleToggleDropdown = () => {
        if (disabled) return;
        setIsOpen(!isOpen);
        if (!isOpen) {
            setActiveIndex(-1);
            // Focus the search when opening, except on touch: there the
            // keyboard would pop up at once and cover the list (ak-adlq).
            const coarse = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
            if (!coarse) {
                setTimeout(() => {
                    searchInputRef.current?.focus();
                }, 100);
            }
        }
    };

    const handleCustomerSelect = (customer: Customer) => {
        setSelectedCustomer(customer);
        onChange(customer.id, customer);
        setIsOpen(false);
        setSearchTerm('');
        triggerRef.current?.focus();
    };

    const closeMenu = () => {
        setIsOpen(false);
        triggerRef.current?.focus();
    };

    // Arrow keys move through the options, Enter picks, Escape closes.
    const handleListKeys = (e: React.KeyboardEvent) => {
        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            closeMenu();
            return;
        }
        if (customers.length === 0) return;
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActiveIndex((i) => Math.min(i + 1, customers.length - 1));
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActiveIndex((i) => Math.max(i - 1, 0));
        } else if (e.key === 'Home') {
            e.preventDefault();
            setActiveIndex(0);
        } else if (e.key === 'End') {
            e.preventDefault();
            setActiveIndex(customers.length - 1);
        } else if (e.key === 'Enter' && activeIndex >= 0 && activeIndex < customers.length) {
            e.preventDefault();
            handleCustomerSelect(customers[activeIndex]);
        }
    };

    // Keep the highlighted option in view.
    useEffect(() => {
        if (!isOpen || activeIndex < 0) return;
        document.getElementById(optionId(activeIndex))?.scrollIntoView({block: 'nearest'});
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeIndex, isOpen]);

    const handleSearchChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        setSearchTerm(e.target.value);
    };

    const clearSelection = () => {
        setSelectedCustomer(null);
        onChange('', undefined);
    };

    return (
        <div className={`${styles.customerDropdown} ${className}`} ref={dropdownRef}>
            <div className={`${styles.dropdownTrigger} ${isOpen ? styles.open : ''} ${disabled ? styles.disabled : ''}`}>
                <button
                    ref={triggerRef}
                    type="button"
                    className={styles.selectButton}
                    onClick={handleToggleDropdown}
                    disabled={disabled}
                    aria-haspopup="listbox"
                    aria-expanded={isOpen}
                    aria-controls={isOpen ? listId : undefined}
                    aria-label={selectedCustomer ? `Customer: ${customerLabel(selectedCustomer).full}. Change customer` : 'Select a customer'}
                    title={selectedCustomer ? customerLabel(selectedCustomer).full : undefined}
                    onKeyDown={(e) => {
                        if (e.key === 'ArrowDown' && !isOpen) {
                            e.preventDefault();
                            handleToggleDropdown();
                        } else if (e.key === 'Escape' && isOpen) {
                            e.preventDefault();
                            e.stopPropagation();
                            closeMenu();
                        }
                    }}
                >
                    <span className={styles.selectedValue}>
                        {selectedCustomer ? (
                            // ak-8kb3 (cgxj F6): the company only when it adds something; on
                            // phones it drops to its own line instead of "(…)" beside a cut name.
                            <span className={`${styles.customerInfo} ${styles.triggerInfo}`}>
                                <span className={styles.customerName}>{customerLabel(selectedCustomer).name}</span>
                                {customerLabel(selectedCustomer).company && (
                                    <span className={styles.customerCompany}>{customerLabel(selectedCustomer).company}</span>
                                )}
                            </span>
                        ) : (
                            <span className={styles.placeholder}>Choose a customer…</span>
                        )}
                    </span>
                    <span className={`${styles.dropdownArrow} ${isOpen ? styles.rotated : ''}`} aria-hidden>
                        ▼
                    </span>
                </button>
                {selectedCustomer && (
                    <button
                        type="button"
                        className={styles.clearButton}
                        onClick={clearSelection}
                        disabled={disabled}
                        aria-label="Clear customer"
                        title="Clear customer"
                    >
                        ×
                    </button>
                )}
            </div>

            {isOpen && (
                <div className={styles.dropdownMenu}>
                    <div className={styles.searchContainer}>
                        <input
                            ref={searchInputRef}
                            type="text"
                            className={styles.searchInput}
                            placeholder="Search customers..."
                            value={searchTerm}
                            onChange={(e) => {
                                handleSearchChange(e);
                                setActiveIndex(-1);
                            }}
                            onKeyDown={handleListKeys}
                            role="combobox"
                            aria-label="Search customers"
                            aria-autocomplete="list"
                            aria-expanded
                            aria-controls={listId}
                            aria-activedescendant={activeIndex >= 0 ? optionId(activeIndex) : undefined}
                        />
                    </div>
                    
                    <div className={styles.customersList} ref={listRef} id={listId} role="listbox" aria-label="Customers" tabIndex={-1} onKeyDown={handleListKeys}>
                        {customers.length === 0 && !loading ? (
                            <div className={styles.noResults}>
                                {searchTerm.trim() ? 'No customers found matching your search' : 'No customers available'}
                            </div>
                        ) : (
                            customers.map((customer, index) => (
                                <div
                                    key={customer.id}
                                    id={optionId(index)}
                                    role="option"
                                    aria-selected={customer.id === value}
                                    className={`${styles.customerItem} ${customer.id === value ? styles.selected : ''} ${index === activeIndex ? styles.active : ''}`}
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={() => handleCustomerSelect(customer)}
                                    ref={index === customers.length - 1 ? lastCustomerElementRef : null}
                                >
                                    <div className={styles.customerInfo} title={customerLabel(customer).full}>
                                        <div className={styles.customerName}>{customerLabel(customer).name}</div>
                                        {customerLabel(customer).company && (
                                            <div className={styles.customerCompany}>{customerLabel(customer).company}</div>
                                        )}
                                        <div className={styles.customerEmail}>{customer.email}</div>
                                    </div>
                                    {customer.defaultTemplate && (
                                        <i className={`ph-fill ph-bookmark-simple ${styles.templateIndicator}`} title="Has default template" aria-label="Has a default template"/>
                                    )}
                                </div>
                            ))
                        )}
                        
                        {loading && (
                            <div className={styles.loadingItem}>
                                <div className={styles.spinner}></div>
                                Loading more customers...
                            </div>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
};

export default CustomerDropdown;