# blog_backend

## 게시글 공개 설정과 MCP 연결

기존 DB에는 백엔드 배포 전에 `migrations/001_post_visibility.sql`을 적용한다.
기존 글과 새로 발행하는 글의 기본값은 공개다. 관리자는 마이페이지의 **게시글 공개 설정**에서 글을 선택해 숨기거나 다시 공개할 수 있다.

MCP 인증용 테이블은 배포 전 `migrations/002_mcp_oauth.sql`로 추가한다.
MCP 클라이언트에 Streamable HTTP 서버 `https://api.leetaesk.com/mcp`를 등록하고 OAuth 로그인을 시작한다. 클라이언트는 동적 클라이언트 등록 및 PKCE를 지원해야 한다.
브라우저에서 기존 카카오 관리자 계정으로 로그인한 후, 연결을 요청한 앱과 콜백 주소, 허용할 작업을 확인하고 **연결 승인**을 누른다.
승인 요청은 10분, 일회용 교환 코드는 1분, MCP 전용 접근 토큰은 발급 후 6개월 유효하다. 만료 후 다시 로그인해 승인한다. 관리자 권한을 회수하면 기존 연결도 거부된다.
클라이언트에 공유 키를 입력할 필요가 없다.

로컬 테스트에서는 백엔드 환경에 `BLOG_API_ORIGIN=http://localhost:3000`, `BLOG_WEB_ORIGIN=http://localhost:3001`을 설정하고 클라이언트에 `http://localhost:3000/mcp`를 등록한다.

`list_posts({})`는 최신 글 50개의 ID, 제목, 공개 상태를 반환한다. 다음 페이지는 응답의 `nextBeforeId`를 `beforeId`로 전달한다.
`set_post_visibility({"postIds":[12,15],"isPrivate":true})`는 두 글을 비공개로 바꾼다.
한 번에 ID 1~100개를 전달할 수 있고 `false`로 다시 공개한다. 없는 ID가 포함되면 전체 요청을 취소한다.
