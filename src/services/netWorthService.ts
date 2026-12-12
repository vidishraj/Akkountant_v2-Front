import axios from './AxiosConfig.tsx';
import {queueRequest} from './AxiosQueueManager.tsx';
import type {NetWorthResponse, ReviewCountsResponse} from '../utils/interfaces.ts';

/**
 * ak-glom (BE ak-lg69): Home net worth and the review-hub counts. Not cached:
 * both should reflect the latest import / review action.
 */
export async function fetchNetWorth(): Promise<NetWorthResponse> {
    return queueRequest(() => axios.get('/netWorth', {cache: false}).then((res) => res.data));
}

export async function fetchReviewCounts(): Promise<ReviewCountsResponse> {
    return queueRequest(() => axios.get('/reviewCounts', {cache: false}).then((res) => res.data));
}
