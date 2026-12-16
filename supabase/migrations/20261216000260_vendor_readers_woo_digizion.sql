-- Price check (16 Dec 2026): two more vendor-site types, and three vendor sites.
--   woocommerce_page  alphaacademyindia.com (CA Praveen Khatod), canamitarora.com
--   digizion_page     pratikjagati.com
-- Adds to the allowed read methods (nothing existing changes) and inserts the
-- three sites with their Shopify vendor names. FAST and Let's Commerce already exist.

alter table public.vendor_sites drop constraint vendor_sites_read_method_check;
alter table public.vendor_sites add constraint vendor_sites_read_method_check
  check (read_method = any (array['edportal_feed', 'shopify_feed', 'vsmart_page', 'letscommerce_page', 'woocommerce_page', 'digizion_page', 'manual']));

with s as (
  insert into public.vendor_sites (name, website_url, read_method, price_basis, status, is_active, instructions)
  values
    ('Alpha Academy (CA Praveen Khatod)', 'https://alphaacademyindia.com', 'woocommerce_page', 'listed', 'working', true,
     '- Zeroinfy price = Alpha Academy''s selling price, ₹1 off a round figure (8,600 → 8,599).'),
    ('CA Namit Arora', 'https://canamitarora.com', 'woocommerce_page', 'listed', 'working', true,
     '- Zeroinfy price = canamitarora.com selling price, ₹1 off a round figure (10,500 → 10,499).' || chr(10) || '- Strike-through = his MRP for the same validity and mode.'),
    ('CA Pratik Jagati', 'https://pratikjagati.com', 'digizion_page', 'listed', 'working', true,
     '- Zeroinfy price = pratikjagati.com selling price, ₹1 off a round figure (8,600 → 8,599).')
  returning id, name
)
insert into public.vendor_site_aliases (vendor_site_id, shopify_vendor)
select s.id, v.vendor
from s
join (values
  ('Alpha Academy (CA Praveen Khatod)', 'CA Praveen Khatod'),
  ('CA Namit Arora', 'CA Namit Arora'),
  ('CA Pratik Jagati', 'CA Pratik Jagati')
) as v(site, vendor) on v.site = s.name;
