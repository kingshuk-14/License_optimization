package com.riseopt.api;

/** HTTP error with a status code; rendered as {"error": message, "status": status} like the edge API. */
public class ApiException extends RuntimeException {
    public final int status;
    public ApiException(int status, String message) { super(message); this.status = status; }
    public static ApiException notFound(String what) { return new ApiException(404, what + " not found"); }
    public static ApiException badRequest(String msg) { return new ApiException(400, msg); }
}
