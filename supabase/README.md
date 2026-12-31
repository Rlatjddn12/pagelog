# 가족 책장 서버 (Supabase)

`migrations/`는 Supabase 프로젝트 `pagelog`에 적용된 SQL 기록입니다.
표에는 직접 접근할 수 없고, 가족 코드를 아는 기기만 `family_*` 함수로 읽고 씁니다.
`functions/book-lookup`은 국립중앙도서관 공개 데이터에서 책 정보를 찾는 Edge Function입니다.
고치면 Supabase에도 다시 배포합니다.

SQL을 바꿀 때는 새 파일을 추가하고 Supabase에도 적용합니다. 적용한 파일은 고치지 않습니다.
가족 코드는 저장소, 이슈, 커밋 메시지에 적지 않습니다.
