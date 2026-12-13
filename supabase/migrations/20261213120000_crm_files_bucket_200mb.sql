-- Chat attachments (videos) can be up to 200MB now. The «crm-files» bucket allowed 50MB.
-- A bigger value only works if the Supabase project's own upload limit is at least as large
-- (Project settings → Storage → «Upload file size limit»).
update storage.buckets
set file_size_limit = 209715200
where id = 'crm-files';
