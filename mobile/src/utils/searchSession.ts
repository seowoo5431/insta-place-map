/** 입력이 바뀐 뒤의 늦은 응답과 이전 목록의 탭을 함께 무효화한다. */
export class SearchSession<T> {
  private generation = 0;
  private pending = false;
  private rows: readonly T[] = [];

  reset() {
    this.generation++;
    this.pending = false;
    this.rows = [];
  }

  begin() {
    if (this.pending) return null;
    this.reset();
    this.pending = true;
    const id = this.generation;
    return (rows: readonly T[]) => {
      if (!this.pending || id !== this.generation) return false;
      this.rows = rows;
      this.pending = false;
      return true;
    };
  }

  contains(item: T) {
    return this.rows.includes(item);
  }
}
