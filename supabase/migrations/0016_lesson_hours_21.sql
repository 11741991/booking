-- Окошки преподавателей — до 21:00 (последнее окошко 20:30–21:00). Длина окошка остаётся 30 минут.
update public.settings set value = '21'::jsonb, updated_at = now() where key = 'lesson_end_hour';
