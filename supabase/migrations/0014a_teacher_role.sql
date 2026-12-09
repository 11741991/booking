-- Новая роль: преподаватель (отдельной миграцией — новое значение enum нельзя использовать в той же транзакции)
alter type public.user_role add value if not exists 'teacher';
