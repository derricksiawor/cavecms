ALTER TABLE `leads`
  ADD COLUMN `form_name` varchar(120) NULL AFTER `payload`,
  ADD COLUMN `cta_label` varchar(120) NULL AFTER `form_name`,
  ADD COLUMN `page_path` varchar(255) NULL AFTER `cta_label`,
  ADD INDEX `idx_leads_form_name` (`form_name`);
