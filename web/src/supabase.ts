// 앱에 넣어 공개해도 되는 값들. 이것만으로는 어떤 기록도 읽을 수 없다(supabase/README.md).
export const SUPABASE_URL = "https://hbimfywxdkawuctvbodn.supabase.co";
export const PUBLIC_KEY = "sb_publishable_jaw1NH-yMlV_mv0JzQRklQ_MW75N_88";
/** Edge Function은 위의 새 형식 키를 받지 않아 같은 권한의 예전 형식 공개 키를 쓴다. */
export const FUNCTION_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhiaW1meXd4ZGthd3VjdHZib2RuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTg2OTU3MjcsImV4cCI6MjExNDI3MTcyN30.YjVjIrGzSoX00NJMkS68IpZF8eKxhHG8kAI-gjrF950";
