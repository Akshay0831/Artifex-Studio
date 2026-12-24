export interface ApiError {
  error: {
    type: string;
    message: string;
    detail?: string;
    timestamp: string;
    status_code: number;
    request_id?: string;
    details?: Record<string, unknown>;
  };
}

type ErrorRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is ErrorRecord =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isHeaderReader = (
  value: unknown,
): value is ErrorRecord & { get: (name: string) => unknown } =>
  isRecord(value) && typeof value.get === 'function';

const getResponse = (error: unknown): ErrorRecord | null => {
  if (!isRecord(error) || !isRecord(error.response)) return null;
  return error.response;
};

const getHttpStatus = (error: unknown): number | undefined => {
  const response = getResponse(error);
  return response && typeof response.status === 'number' ? response.status : undefined;
};

const getRequestId = (error: unknown): string | undefined => {
  const response = getResponse(error);
  const directError = isRecord(error) ? error : null;
  const directId = directError && (
    typeof directError.request_id === 'string'
      ? directError.request_id
      : directError.requestId
  );
  if (typeof directId === 'string' && directId.trim()) return directId;
  if (!response) return undefined;

  const data = isRecord(response.data) ? response.data : null;
  const payload = data && isRecord(data.error) ? data.error : data;
  const bodyId = payload && (
    typeof payload.request_id === 'string'
      ? payload.request_id
      : payload.requestId
  );
  if (typeof bodyId === 'string' && bodyId.trim()) return bodyId;

  const headers = response.headers;
  const headerId = isRecord(headers) ? headers['x-request-id'] : undefined;
  if (typeof headerId === 'string' && headerId.trim()) return headerId;
  const fetchedHeaderId = isHeaderReader(headers) ? headers.get('X-Request-ID') : undefined;
  return typeof fetchedHeaderId === 'string' && fetchedHeaderId.trim()
    ? fetchedHeaderId
    : undefined;
};

const serverFailureMessage = (requestId?: string) => {
  const message = 'The Artifex backend could not complete this request. Check that it is running, then retry.';
  return requestId
    ? `${message} If it persists, share reference ${requestId} with support.`
    : message;
};

const isNetworkFailure = (error: unknown): boolean => {
  if (!isRecord(error) || typeof error.message !== 'string') return false;
  return /network error|failed to fetch|econnrefused|err_network/i.test(error.message);
};

export class ApiErrorHandler {
  /**
   * Handle API errors and return user-friendly messages
   */
  static handleError(error: unknown): string {
    if (!error) return 'An unknown error occurred.';

    // Handle HTTP errors
    const response = getResponse(error);
    if (response) {
      const status = typeof response.status === 'number' ? response.status : 0;
      const data = isRecord(response.data) ? response.data : null;
      const requestId = getRequestId(error);
      
      // Handle FastAPI validation errors
      if (status === 422 && data?.detail !== undefined) {
        return this.formatValidationErrors(data.detail);
      }
      
      // Handle standard API errors
      if (data && isRecord(data.error)) {
        return this.formatApiError(data.error, status, requestId);
      }
      
      // Handle HTTP status codes
      return this.getHttpErrorMessage(status, requestId);
    }

    // Handle network errors
    if (isNetworkFailure(error)) {
      return 'Cannot reach the Artifex backend. Start it with the platform launcher, verify the local API address, and retry.';
    }

    // Handle other errors
    if (isRecord(error) && typeof error.message === 'string') {
      if (
        error.type === 'internal_error' ||
        (typeof error.status_code === 'number' && error.status_code >= 500)
      ) {
        return serverFailureMessage(getRequestId(error));
      }
      const statusMessage = error.message.match(/request failed with status code (\d{3})/i);
      if (statusMessage && Number(statusMessage[1]) >= 500) {
        return serverFailureMessage(getRequestId(error));
      }
      if (/^internal server error$/i.test(error.message)) {
        return serverFailureMessage(getRequestId(error));
      }
      return error.message;
    }

    return 'An unexpected error occurred.';
  }

  /**
   * Format FastAPI validation errors
   */
  private static formatValidationErrors(detail: unknown): string {
    if (Array.isArray(detail)) {
      const messages = detail.flatMap((entry: unknown) => {
        if (!isRecord(entry) || typeof entry.msg !== 'string') return [];
        const field = Array.isArray(entry.loc)
          ? entry.loc.filter((part): part is string | number => typeof part === 'string' || typeof part === 'number').join('.')
          : '';
        return [field ? `${field}: ${entry.msg}` : entry.msg];
      });
      return messages.length ? messages.join('; ') : 'Invalid request data.';
    }
    
    if (typeof detail === 'string') {
      return detail;
    }
    
    return 'Invalid request data.';
  }

  /**
   * Format API error with type-specific messages
   */
  private static formatApiError(error: ErrorRecord, status: number, requestId?: string): string {
    const type = typeof error.type === 'string' ? error.type : '';
    if (status >= 500 || type === 'internal_error') return serverFailureMessage(requestId);

    const details = isRecord(error.details) ? error.details : {};
    switch (type) {
      case 'validation_error':
        return typeof error.detail === 'string' ? error.detail : 'Invalid request data.';
      
      case 'authentication_error':
        return 'Invalid API credentials. Please check your API key';
      
      case 'authorization_error':
        return 'You are not authorized to perform this action';
      
      case 'not_found':
        return typeof details.resource === 'string' ? details.resource : 'Resource not found';
      
      case 'rate_limit_exceeded':
        return 'Rate limit exceeded. Please try again later';
      
      case 'external_api_error':
      {
        const provider = typeof details.provider === 'string' ? details.provider : 'External';
        return `${provider} service error. Please retry.`;
      }
      
      case 'insufficient_quota':
      {
        const quotaProvider = typeof details.provider === 'string' ? details.provider : 'API';
        return `${quotaProvider} quota exceeded. Please upgrade your plan`;
      }
      
      case 'model_not_available':
      {
        const model = typeof details.model === 'string' ? details.model : 'Requested model';
        const modelProvider = typeof details.provider === 'string' ? details.provider : 'provider';
        return `Model '${model}' is not available for ${modelProvider}`;
      }
      
      case 'invalid_request':
        return typeof error.detail === 'string' ? error.detail : 'Invalid request';
      
      default:
        return typeof error.message === 'string' ? error.message : 'The request could not be completed.';
    }
  }

  /**
   * Get HTTP status code messages
   */
  private static getHttpErrorMessage(status: number, requestId?: string): string {
    if (status >= 500) return serverFailureMessage(requestId);

    const messages: Record<number, string> = {
      400: 'Bad request',
      401: 'Authentication required',
      403: 'Access denied',
      404: 'Resource not found',
      422: 'Invalid request data',
      429: 'Too many requests',
    };

    return messages[status] || 'The request could not be completed.';
  }

  /**
   * Handle specific API errors with retry logic
   */
  static handleWithRetry<T>(
    apiCall: () => Promise<T>,
    maxRetries: number = 3,
    retryDelay: number = 1000
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      let attempt = 0;
      
      const tryAgain = () => {
        attempt++;
        
        if (attempt > maxRetries) {
          reject(new Error('Maximum retry attempts reached'));
          return;
        }
        
        setTimeout(() => {
          apiCall()
            .then(resolve)
            .catch((error: unknown) => {
              if (this.isRetryable(error)) {
                console.log(`Retry attempt ${attempt}/${maxRetries}`);
                tryAgain();
              } else {
                reject(error);
              }
            });
        }, retryDelay * attempt);
      };
      
      tryAgain();
    });
  }

  /**
   * Log API errors for debugging
   */
  static logError(error: unknown, context?: string) {
    console.error(`API Error${context ? ` (${context})` : ''}:`, {
      message: this.handleError(error),
      status: getHttpStatus(error),
      requestId: getRequestId(error),
    });
  }

  /**
   * Check if error is retryable
   */
  static isRetryable(error: unknown): boolean {
    const status = getHttpStatus(error);
    return status === undefined || status >= 500 || status === 429;
  }
}

// Export a convenience hook for React components
export function useApiErrorHandler() {
  return ApiErrorHandler;
}