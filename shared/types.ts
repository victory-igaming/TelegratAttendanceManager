export type ApiResponse<T> = {
  data?: T;
  message?: string;
  error?: string;
};

export type AttendanceStatus = "checked_in" | "on_break" | "checked_out";
