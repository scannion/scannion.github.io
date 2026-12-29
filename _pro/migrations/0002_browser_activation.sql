-- Existing purchases keep their original terms. New plans bind one profile per purchase.
ALTER TABLE purchases ADD COLUMN browser_digest TEXT;
