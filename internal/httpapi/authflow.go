package httpapi

import "net/http"

// POST /api/logout — clears the caller's cookie; no session required.
func (s *Server) logout(w http.ResponseWriter, _ *http.Request) {
	w.Header().Add("Set-Cookie", s.clearCookie())
	writeJSON(w, http.StatusOK, okResponse{OK: true})
}

// POST /api/logout/all — bumps the account's session version, invalidating
// every cookie ever issued for it; passkeys are untouched. Cookie-only.
func (s *Server) logoutAll(w http.ResponseWriter, r *http.Request) {
	u := s.requireSession(w, r)
	if u == nil {
		return
	}
	if _, err := s.ST.BumpSessionVersion(u.ID); err != nil {
		serverError(w)
		return
	}
	w.Header().Add("Set-Cookie", s.clearCookie())
	writeJSON(w, http.StatusOK, okResponse{OK: true})
}
