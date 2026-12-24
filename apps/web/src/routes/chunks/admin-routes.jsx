import { AdminGenresPage } from "../../pages/admin/genres-page.jsx";
import { AdminMovieEditorPage } from "../../pages/admin/movie-editor-page.jsx";
import { AdminMoviesPage } from "../../pages/admin/movies-page.jsx";
import { AdminUsersPage } from "../../pages/admin/users-page.jsx";

export function AdminGenresRoute() {
  return <AdminGenresPage />;
}

export function AdminMoviesRoute() {
  return <AdminMoviesPage />;
}

export function AdminMovieNewRoute() {
  return <AdminMovieEditorPage mode="create" />;
}

export function AdminMovieEditRoute() {
  return <AdminMovieEditorPage mode="edit" />;
}

export function AdminUsersRoute() {
  return <AdminUsersPage />;
}
