-- ============================================================
-- MySQL setup script for Speech-to-Text project
-- Run this once before starting Django:
--   mysql -u root -p < setup_db.sql
-- ============================================================

CREATE DATABASE IF NOT EXISTS speech_to_text_db
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE speech_to_text_db;

-- Django will create this table via migrations,
-- but here it is for reference / manual setup:
CREATE TABLE IF NOT EXISTS transcriptions (
  id          BIGINT UNSIGNED  AUTO_INCREMENT PRIMARY KEY,
  title       VARCHAR(255)     NOT NULL DEFAULT '',
  text        LONGTEXT         NOT NULL,
  language    VARCHAR(20)      NOT NULL DEFAULT 'en-US',
  duration    FLOAT            NOT NULL DEFAULT 0,
  created_at  DATETIME(6)      NOT NULL,
  updated_at  DATETIME(6)      NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

