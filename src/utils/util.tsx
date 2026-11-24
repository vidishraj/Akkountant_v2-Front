import {wireCalendarParts} from "./wireDate.ts";
import MilleniaCreditIcon from "../assets/icons/millenia-credit.jpg";
import HdfcDebitIcon from "../assets/icons/hdfc-debit.png";
import IciciAmazonPayIcon from "../assets/icons/icici-amazon-pay.png";
import YesBankAceIcon from "../assets/icons/yes-bank-ace.png";
import YesBankDebitIcon from "../assets/icons/yes-bank-debit.webp";
import BoiIcon from "../assets/icons/boi.png";
import HdfcRegaliaIcon from "../assets/icons/hdfc-regalia.png";

const bankIcons: Record<string, string> = {
    Millenia_Credit: MilleniaCreditIcon,
    HDFC_DEBIT: HdfcDebitIcon,
    HDFC_REGALIA: HdfcRegaliaIcon,
    ICICI_AMAZON_PAY: IciciAmazonPayIcon,
    YES_BANK_ACE: YesBankAceIcon,
    YES_BANK_DEBIT: YesBankDebitIcon,
    BOI: BoiIcon,
};

export const convertToLocaleString = (dateString: string): string => {
    const date = new Date(dateString);
    return date.toLocaleString(undefined, {
        year: "numeric",
        month: "long",
        day: "numeric",
        weekday: "short",
    });
};

export const getFirstAndLastDateOfMonth = (monthYear: string) => {
    // Parse the month and year from the string
    const [monthName, year] = monthYear.split(", ");
    const monthIndex = new Date(`${monthName} 1, ${year}`).getMonth(); // Get the month index from the name

    // First day of the month
    const firstDate = new Date(Number(year), monthIndex, 2);
    const firstDay = firstDate.toISOString().split("T")[0]; // 'yyyy-mm-dd' format

    // Last day of the month
    const lastDate = new Date(Number(year), monthIndex + 1, 1);
    const lastDay = lastDate.toISOString().split("T")[0]; // 'yyyy-mm-dd' format

    return {
        firstDay,
        lastDay,
    };
};

export const getLast5Months = () => {
    const months = [];
    const currentDate = new Date();

    for (let i = 0; i < 5; i++) {
        const monthDate = new Date(currentDate.getFullYear(), currentDate.getMonth() - i, 1);
        const monthName = monthDate.toLocaleString('default', {month: 'long'});
        const year = monthDate.getFullYear();
        months.push(`${monthName}, ${year}`);
    }

    return months;
}


export const getBankIcon = (bankKey: string): string | null => {
    return bankIcons[bankKey] || null;
};

export function formatDateString(dateString: string) {
    const optionsFullDate: Intl.DateTimeFormatOptions = {year: "numeric", month: "long", day: "numeric", timeZone: "UTC"};
    const optionsYearMonth: Intl.DateTimeFormatOptions = {year: "numeric", month: "long", timeZone: "UTC"};

    // ak-4msw: `yyyy-mm-dd`, naive datetimes and Flask HTTP-dates
    // ("Fri, 23 Dec 2022 23:30:00 GMT" — a naive IST datetime the BE
    // mislabels as GMT) are read from their date fields and formatted in
    // UTC, so no browser timezone can shift the day (the old code parsed
    // then formatted browser-local: +1 day for late-evening rows in IST,
    // −1 day for "yyyy-mm-dd" west of UTC).
    const parts = wireCalendarParts(dateString);
    if (parts) {
        return new Date(Date.UTC(parts.y, parts.m - 1, parts.d)).toLocaleDateString(undefined, optionsFullDate);
    }

    // Check if the input matches the `yyyy-mm` format
    if (/^\d{4}-\d{2}$/.test(dateString)) {
        const [year, month] = dateString.split("-");
        const date = new Date(Date.UTC(Number(year), Number(month) - 1, 1));
        return date.toLocaleDateString(undefined, optionsYearMonth);
    }

    // If none of the formats match, return the original string
    return "Invalid date format";
}
