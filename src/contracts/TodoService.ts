import type { LoadTodosInput, TodoMutationInput, TodoSnapshot } from '../domain/todo';

export interface TodoService {
  loadTodos(input: LoadTodosInput): Promise<TodoSnapshot>;
  mutateTodo(input: TodoMutationInput): Promise<TodoSnapshot>;
}
