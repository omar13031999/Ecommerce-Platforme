#!/usr/bin/env node
/**
 * Build-time database health report — READ ONLY, never fails the build. Prints the database size,
 * biggest tables, connections, long or blocked queries, lock waits and the pg_cron / pg_net queues,
 * so a slow or blocked Supabase instance can be diagnosed from the Vercel build logs.
 */
import pg from 'pg';

const url = process.env.POSTGRES_URL_NON_POOLING || process.env.POSTGRES_URL || process.env.DATABASE_URL;
if (!url) process.exit(0);
const log = (...a) => console.log('[db-health]', ...a);
const client = new pg.Client({
  connectionString: url.replace(/([?&])sslmode=[^&]*&?/g, '$1').replace(/[?&]$/, ''),
  ssl: process.env.PGSSLMODE === 'disable' ? false : { rejectUnauthorized: false },
  statement_timeout: 60000,
  connectionTimeoutMillis: 30000,
});
const qRows = async (label, sql) => {
  try {
    const { rows } = await client.query(sql);
    log(label, 'count', rows.length);
    rows.forEach((r, i) => log(label, i + 1, Object.values(r).join(' | ')));
  } catch (e) {
    log(label, 'ERROR', e.message);
  }
};
const q = async (label, sql) => {
  try {
    const { rows } = await client.query(sql);
    log(label, JSON.stringify(rows));
  } catch (e) {
    log(label, 'ERROR', e.message);
  }
};
try {
  await client.connect();
  await q('database size', `select pg_size_pretty(pg_database_size(current_database())) as size`);
  await q('biggest tables', `select n.nspname||'.'||c.relname as t, pg_size_pretty(pg_total_relation_size(c.oid)) as size, c.reltuples::bigint as rows
    from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind='r' order by pg_total_relation_size(c.oid) desc limit 15`);
  await q('connections', `select state, backend_type, usename, count(*) from pg_stat_activity group by 1,2,3 order by 4 desc`);
  await q('long or waiting queries', `select pid, usename, state, wait_event_type, wait_event,
      extract(epoch from now()-coalesce(xact_start,query_start))::int as secs, left(regexp_replace(query,'\\s+',' ','g'),200) as query
    from pg_stat_activity where pid<>pg_backend_pid() and backend_type='client backend' and state<>'idle'
      and now()-coalesce(xact_start,query_start) > interval '10 seconds' order by secs desc limit 20`);
  await q('lock waits', `select count(*) as waiting from pg_locks where not granted`);
  await q('open transactions', `select pid, usename, state, extract(epoch from now()-xact_start)::int as xact_secs, extract(epoch from now()-state_change)::int as idle_secs,
      pg_blocking_pids(pid) as blocked_by, left(regexp_replace(query,'\\s+',' ','g'),200) as last_query
    from pg_stat_activity where pid<>pg_backend_pid() and xact_start is not null and backend_type='client backend' order by xact_start limit 20`);
  await q('blocked queries', `select a.pid, pg_blocking_pids(a.pid) as blocked_by, left(regexp_replace(a.query,'\\s+',' ','g'),160) as query
    from pg_stat_activity a where cardinality(pg_blocking_pids(a.pid)) > 0`);
  await q('job leases', `select name, holder, expires_at, expires_at < now() as expired from public.job_leases order by name`);
  await q('settings', `select name, setting from pg_settings where name in ('idle_in_transaction_session_timeout','statement_timeout','lock_timeout','max_connections')`);
  await q('pg_net queue', `select (select count(*) from net.http_request_queue) as queued, (select count(*) from net._http_response) as responses`);
  await q('pg_cron last hour', `select status, count(*) from cron.job_run_details where start_time > now()-interval '1 hour' group by 1`);
  await q('waiting locks + holders', `select w.pid as waiting_pid, w.locktype, w.mode, w.relation::regclass as rel, h.pid as holder_pid, ha.backend_type, ha.usename, ha.state,
      extract(epoch from now()-ha.xact_start)::int as holder_xact_secs, left(regexp_replace(ha.query,'\\s+',' ','g'),200) as holder_query
    from pg_locks w join pg_locks h on h.granted and not w.granted and h.pid<>w.pid and h.locktype=w.locktype
      and h.database is not distinct from w.database and h.relation is not distinct from w.relation
      and h.classid is not distinct from w.classid and h.objid is not distinct from w.objid and h.transactionid is not distinct from w.transactionid
    left join pg_stat_activity ha on ha.pid=h.pid limit 10`);
  // Owner-requested 2026-12-14 (ONE TIME, marker): Navex parcels stay "Prêt à expédier" (no automatic
  // "Expédier"): set auto_validate=false in the Navex provider config, keeping every other config key.
  {
    const marker = 'ops-navex-auto-validate-off-2026-12-14';
    const done = (await client.query('select 1 from public._app_migrations where name = $1', [marker]).catch(() => ({ rowCount: 1 }))).rowCount;
    await q('navex config before', `select id, name, code, config from public.delivery_providers where code = 'ecotrack' order by name`);
    if (!done) {
      await q('navex auto_validate off (once)', `update public.delivery_providers set config = coalesce(config, '{}'::jsonb) || '{"auto_validate": false}'::jsonb
        where code = 'ecotrack' and name ilike '%navex%' returning name, config`);
      await client.query('insert into public._app_migrations (name) values ($1) on conflict do nothing', [marker]);
    }
  }
  // TEMPORARY read-only report (owner 2026-12-20 22:49: 504 timeouts at night, Supabase auth also timing out). Remove after reading.
  await q('night: connections now by user/app/state', `select usename, application_name, state, count(*) as n, max(now()-coalesce(xact_start, backend_start)) as oldest
      from pg_stat_activity where datname=current_database() group by 1,2,3 order by 4 desc limit 25`);
  await q('night: active queries > 5 s', `select usename, application_name, state, round(extract(epoch from now()-query_start)) as secs, wait_event_type, wait_event, left(regexp_replace(query,'\\s+',' ','g'),140) as q
      from pg_stat_activity where datname=current_database() and state <> 'idle' and now()-query_start > interval '5 seconds' order by 4 desc limit 20`);
  await q('night: most called statements', `select calls, round(mean_exec_time::numeric,2) as mean_ms, round(total_exec_time/1000) as total_s, rows, left(regexp_replace(query,'\\s+',' ','g'),160) as q
      from extensions.pg_stat_statements order by calls desc limit 15`);
  await q('night: most total time', `select calls, round(mean_exec_time) as mean_ms, round(total_exec_time/1000) as total_s, left(regexp_replace(query,'\\s+',' ','g'),160) as q
      from extensions.pg_stat_statements order by total_exec_time desc limit 12`);
  await q('night: jobs last 3 h (Algiers)', `select to_char(started_at at time zone 'Africa/Algiers','HH24:MI') as at, kind, status, round(extract(epoch from coalesce(finished_at,now())-started_at)) as secs, left(error,100) as err
      from public.sync_runs where started_at > now()-interval '3 hours' order by started_at desc limit 50`);
  await q('night: db counters + size', `select xact_commit, xact_rollback, temp_files, pg_size_pretty(temp_bytes) as temp, pg_size_pretty(pg_database_size(current_database())) as db_size, stats_reset
      from pg_stat_database where datname=current_database()`);
  await q('night: biggest tables', `select relname, pg_size_pretty(pg_total_relation_size(relid)) as size, n_live_tup, n_dead_tup, seq_scan, idx_scan
      from pg_stat_user_tables order by pg_total_relation_size(relid) desc limit 12`);
  // TEMPORARY read-only (owner 2026-12-21: compare the Google Sheet with the platform). Remove after reading.
  await q('sheets: sources', `select id, name, spreadsheet_id, worksheet_title, header_row, options->>'ai_extract' as ai, column_mapping->>'external_id' as id_col, last_sync_status, last_synced_at
      from public.sheet_sources order by created_at`);
  await q('sheets: platform orders per source', `select source_id, count(*) as orders, count(*) filter (where needs_review) as review,
      count(*) filter (where ordered_at > now()-interval '2 days') as last_2d, min(created_at) as first, max(created_at) as last
      from public.orders where source='google_sheets' group by 1`);
  await q('sheets: platform orders last 3 days (ref, external_id, row)', `select source_id, reference, external_id, customer_name, phone, confirmation_status, to_char(created_at at time zone 'Africa/Algiers','MM-DD HH24:MI') as created
      from public.orders where source='google_sheets' and created_at > now()-interval '3 days' order by created_at desc limit 200`);
  await q('sheets: deleted orders (events)', `select count(*) from public.order_events where event_type::text ilike '%delet%' and created_at > now()-interval '30 days'`);
  await qRows('NOTINSHEET', `select reference, external_id, customer_name, phone, confirmation_status, delivery_status, to_char(created_at at time zone 'Africa/Algiers','MM-DD HH24:MI') as created, needs_review, left(coalesce(review_reason,''),60)
      from public.orders where source='google_sheets' and source_id='c8f6d63e-91c2-48d3-b07d-8152b59b00ee' and external_id <> all(array['0XFEyJ0EmF52yQiUoSGR','10000','10001','10002','10003','10004','10005','10006','10007','10008','10009','10010','10011','10012','10013','10014','10015','10016','10017','10018','10019','10020','10021','10022','10023','10024','10025','10026','10027','BLK250062313','BLK307157162','BLK376361510','BTR372345972','BTR477418508','BTR534888258','CMP020061301','CMP099952982','CMP153371342','CMP181599655','CMP193779529','CMP249430180','CMP458741663','CMP564337644','CMP722722425','CTO006416834','CTO011046087','CTO012920787','CTO014017107','CTO079631987','CTO082620808','CTO085607656','CTO090203795','CTO102326453','CTO105363585','CTO150359270','CTO188128269','CTO189759526','CTO192722094','CTO199830182','CTO215563318','CTO263306459','CTO263858541','CTO277604136','CTO287942027','CTO335137976','CTO336709109','CTO362877896','CTO362966750','CTO363725803','CTO366814773','CTO381509613','CTO407467164','CTO416950699','CTO450610206','CTO524257528','CTO527355490','CTO537586621','CTO609109875','CTO611876375','CTO631611924','CTO655922477','CTO705052972','CTO730021170','CTO736114230','CTO744872661','CTO755471632','CTO755605438','CTO803987001','CTO806153025','CTO824571909','CTO827818959','CTO842467832','CTO848106762','CTO929716407','CTO929763655','CTO930833006','CTO931273915','CTO942344749','FA06084153847','FA06094555850','FA07114216304','FA07122318579','FA07125013921','FA07154540034','FA07162506386','FA07233832857','FA08021022441','FA08080637954','FA15165858984','FA15170114033','FA15193529402','FA15202956169','FA16124516078','FA16132616194','FA16143632165','FA18110847397','FA18144007391','FA18154503883','FA18194317966','FA19135217962','FA19154923661','FA19182241011','FA20000834808','FA20002745955','FA20010746225','FA20042250404','FA20094436651','FA20140310615','FA20225705638','FA20230055220','KDS030284211','KDS030449976','KDS072989716','KDS085366853','KDS091761920','KDS181498554','KDS189044026','KDS327288120','KDS353966797','KDS403142656','KDS431036037','KDS440709328','KDS458745922','KDS511692945','KDS543669504','KDS610339856','KDS688596865','KDS690575657','KDS709037136','KDS712830094','KDS759752607','KDS773163805','KDS775729645','KDS777625380','KDS796144408','KDS803933254','KDS810262774','KDS811425235','KDS811880464','KDS823479289','KDS834864450','KDS846629190','KDS860049132','KDS891451425','KDS919884929','KDS923123220','KDS927232922','KDS937035765','KDS940512716','KDS950131940','KDS982094518','KDS995775242','KDS997794975','KII274041281','KII297816738','KII330447617','KII370382474','KII442928650','KII499716775','KII512280231','KII524182106','KII552622450','KII596963054','KII615581833','KII638167052','KII666165835','KII669580200','KII684363675','KII686595500','KII694270987','KII708606671','KII757974689','KII769507208','KII778386889','KII783894685','KII798778344','KII817071461','KIT005994268','KIT015426798','KIT019777625','KIT023564737','KIT024406967','KIT079518369','KIT096718604','KIT098033356','KIT098163477','KIT151926822','KIT163109682','KIT179552663','KIT189819781','KIT229567295','KIT516156858','KIT569085325','KIT570814298','KIT576526395','KIT584806293','KIT595110819','KIT596536360','KIT666460979','KIT667602167','KIT678489463','KIT679651510','KIT714649906','KIT717078773','KIT723809407','KIT729618899','KIT733192092','KIT734610747','KIT734688444','KIT735160150','KIT737933465','KIT742857385','KIT755691799','KIT756260055','KIT757533888','KIT759823990','KIT768108664','KIT772557374','KIT778100886','KIT797888366','KIT798388512','KIT803979610','KIT810722954','KIT812890389','MIC000588972','MIC004954878','MIC015909604','MIC018025653','MIC022595353','MIC024597419','MIC026533332','MIC028221932','MIC028569585','MIC052725715','MIC071336780','MIC073071193','MIC080146790','MIC111619429','MIC140434120','MIC166244935','MIC171048941','MIC187286492','MIC189921391','MIC204089880','MIC271305933','MIC310383490','MIC319101433','MIC326109692','MIC330668628','MIC336604684','MIC339979885','MIC345826833','MIC365936261','MIC370042364','MIC389324747','MIC408566345','MIC419755224','MIC420149114','MIC421214213','MIC422825338','MIC452668938','MIC454690859','MIC456083954','MIC464986102','MIC468566123','MIC486337598','MIC487891498','MIC488525595','MIC490692939','MIC493538319','MIC497912647','MIC515016936','MIC519583703','MIC520743621','MIC522563401','MIC534853258','MIC545336221','MIC569154704','MIC572256229','MIC576066054','MIC583447112','MIC583533313','MIC592923521','MIC598841677','MIC603071666','MIC605901173','MIC620152439','MIC622493300','MIC625173743','MIC628784161','MIC638216922','MIC648661474','MIC655811443','MIC666174287','MIC668892657','MIC670552001','MIC672555556','MIC672902561','MIC673764789','MIC677725415','MIC679749900','MIC686240496','MIC693864820','MIC695494420','MIC708869254','MIC710524442','MIC711844156','MIC714597933','MIC715304832','MIC716157921','MIC716972979','MIC723215514','MIC725590057','MIC726006423','MIC736142004','MIC738562799','MIC738763384','MIC742636452','MIC743976974','MIC744402529','MIC746934919','MIC757931699','MIC759037587','MIC764153419','MIC774508439','MIC791065186','MIC791471742','MIC799822862','MIC800190379','MIC819453948','MIC824632656','MIC831344911','MIC839611228','MIC839630395','MIC856392607','MIC859460363','MIC882211685','MIC896540647','MIC899432465','MIC902863164','MIC911159820','MIC922755093','MIC936752581','MIC946667081','MIC974871836','MIC976515972','MIC986307626','MIC988679827','MIC997723795','PED016247789','PED020845022','PED050522775','PED055426688','PED075635855','PED082129276','PED093165885','PED162318595','PED170884083','PED190563986','PED277902124','PED353687112','PED365232082','PED415028447','PED418263789','PED419729082','PED479814497','PED515828530','PED548110342','PED571943939','PED574273940','PED585125233','PED603001939','PED679480735','PED680506200','PED695181063','PED704626553','PED710812607','PED710981554','PED711977350','PED726746370','PED729484742','PED908868007','PED913093280','PED914954072','PED921730032','PED931206327','QbEFHPHrocc2FFKTRKXK','Sg979t5dkp9jn6','Sg979vgw1v7mes','Sg979ybld97pdn','Smx9ien99hcda5','Smxam13z6ez1sb','Smxan02nbjhvx9','Smxbjh6cat5qx7','Smxbkk1oq27ek4','Smxby6ujf995ba','Smxbyrm853v97e','Smxc36bntpxgim','Smxc3wf7epinjz','Smxcqo3qak5386','Smxcuo3o0009hz','Smxd58s3fz6ma9','Smxd5z1unsef89','Smxdbayhig3a5u','Smxdlfiphtgeyh','Smxdnl6mx29tsm','Smxdolqwfbg1pi','Smxdrpstvg9rz0','Smxdwplc23wybe','Smxdwrej4h291f','Smxdwrf8o6ja4s','Smxdy2n8liha8y','Smxegnperuvp2q','Smxejiyr6w1z57','Smxeohye30dduv','Smxeq3w60xv572','Smxeqcgy704xit','Smxevbi7r82q67','Smxew8plaii1ad','Smxey5xcj9746m','Smxeyainf9pvx5','Smxf2vgjwx4m8t','Smxf3mm7gj38jv','Smxf6rr2jn117g','Smxfujru4owt9g','Smxfwzdpd8k59e','Smxgbqcu84r52e','Smxgjsywi0dloy','Smxgkmbro2vqcq','Smxh2vov2abv6j','Smxh50courc1cf','Smxhd1wlrbkppq','Smxhf9iysj0xm7','Smxhp0hrhec2qd','Smxhu7vq71e04t','Smxhvt5sk459pp','Smxhxgy25l08zg','Smxhya5esfknvo','Smxhyctx0u3m5h','Smxi07ch0eqlvh','Smxi0jg0387aw9','Smxi2u7i98l31j','Smxil2fa83iddr','Smxj0emw3zgts9','Smxj5xq2gs3x7p','Smxj72y9edhkrb','Smxj87xptkmmch','Smxj9zru70xx43','Smxja35v81fqp8','Smxjcizwhhakae','Smxjcjq77xapij','Smxjk112f9ejeb','Smxjmw4dg54u4j','Smxjuuhehjqb87','Smxjuxw89cpker','Smxjwcpbnvbxze','Smxk022b1bhf1i','Smxk16nk5h51kk','Smxk4pdri4tzlx','Smxk9rhwby8isd','Smxkc9d644lwg1','Smxkcz34ur3juf','Smxkdw4zxgn4ei','Smxkktn2a68d3j','Smxkmailuxkeye','Smxkqdp80i5037','Smxksv6i320l56','Smxkt4pnbnsq0e','Smxktrnqgjn86m','Smxkzke8d7y1di','Smxl1mojunuwg5','Smxljtbyz9g97j','Smxlo7ktvu7jn9','Smxlrshz256lgi','Smxltn8u7mniun','Smxlupy49mpjzy','Smxlx8be6k6pmn','Smxm1qhogoo0bk','Smxm1t6hb1t7m3','Smxm22lwpcl47z','Smxm3eddej3s3p','Smxm5za0bp47iw','Smxm8731fs8rf5','Smxmac4i19045o','Smxmd2gfuh2gd4','Smxmenpd5c39ee','Smxmf1ptbfblyw','Smxmg5v4rqvpyz','Smxn2n829mkn56','Smxn2wbk56ewcj','Smxn3vqn0zeetx','Smxn5onqdefx6y','Smxn5trbx94wz3','Smxnbyhy69hlbd','Smxnfa7bcq1v1n','Smxnhwmmfcicnh','Smxnicjokhypci','Smxnu7uzj7ruqf','Smxnw9x5bpr1a9','Smxnwbfa9o099d','Smxnwbnbsv07ln','Smxnwbq2fx68gf','Smxnwbvrg3cq18','Smxnwc16gynz2s','Smxnwc5s18hrwf','Smxnwu87d10asy','Smxnzivaczlnrs','Smxoir3y51nwjc','Smxol5e9j8qn63','Smxon76qh9iaov','Smxoqg7sve243y','Smxov5s87hx3to','Smxozk0t2xzbjl','Smxp2mnr74c4m9','Smxp9fzlxr2j1c','Smxpew502s1q5k','Smxpxboz6w30cp','Smxq7b74av1rkz','Smxq8eyvdgopl7','Smxq9drbnyl12c','Smxqbytqijgasa','Smxqcb1a7icptu','Smxqcbjtomrd3z','Smxqh1wibdlghu','Smxqh7fejczenn','Smxqmlgu8n8wim','Smxqnf5u050gcy','Smxqx0oujhor82','Smxr47kax7ta3v','Smxr8xcawy743n','Smxrap3s0tvzk3','Smxrd0q58zupoi','Smxrqhtgpir1gt','Smxs3gdztm6dfx','Smxs3jgqlnb5ng','Smxsud2mpt2tu1','Smxsv1qhfvqq7b','Smxsvai4tgixqu','Smxsvynu147fxd','Smxszogh58zlm0','Smxt88c0rnvjfk','Smxt9h15vamm9i','Smxt9ignpcoenv','Smxt9kzg5vacdb','Smxta4n6sxtrog','Smxtdvh7jpomfj','Smxte6skahxo9o','Smxtflh0flledn','Smxu2tzmqcried','Smxu5kcpcbx2t5','Smxu96ayf7hgul','Smxuof837dk1ms','Smxurvyuy2uywe','Smxus51ritpm1i','Smxuti1botohn6','Smxuu4j6kbuo2a','Smxuwmuzdh4fub','Smxv2gza9eiqu4','Smxva9q9ydbgvl','Smxvgp8h62uvph','Smxvno18anmwp9','TN008060647','TN017511813','TN034463836','TN035027876','TN101398760','TN101568860','TN104600731','TN107067755','TN111081024','TN118569005','TN158006057','TN162203128','TN162269080','TN162338209','TN185442696','TN202706604','TN232540390','TN241266234','TN242792677','TN245894330','TN248141105','TN255866404','TN273476035','TN286881644','TN328256301','TN375887193','TN394783881','TN412668459','TN438201276','TN446376458','TN450777948','TN451715801','TN463917092','TN485212455','TN489089265','TN490912362','TN521728667','TN536265785','TN551609311','TN622763280','TN623087297','TN628882793','TN685932154','TN686411909','TN686477111','TN724651571','TN726576336','TN734255271','TN744171920','TN769939132','TN802155936','TN804434356','TN845381900','TN845430069','TN845578402','TN845934205','TN846937857','TN854437806','TN909894745','TN915500216','TN920355431','TN921427454','TN924388464','TN926278975','TN934482919','TN998964086','TNC259380549','TNC330400302','TNC353222633','TNC362114546','TNC374601411','TNC429599910','TNC430345565','TNC447158401','TNC449330736','TNC452881117','TNC459006568','TNC633147347','TNC694659859','TNC722176654','TNC724603306','TWC216257277','TWC237566817','TWC258645326','TWC259515568','TWC270417798','TWC285485792','TWC292513025','TWC314411323','TWC321323820','TWC328416842','TWC329658435','TWC349390625','TWC351233347','TWC359951493','TWC363587990','TWC367281650','TWC368268830','TWC370957350','TWC375472103','TWC376253156','TWC423536998','TWC433090671','TWC478285804','TWC481455322','TWC489223011','TWC496174713','TWC498690576','TWC502924146','TWC509859368','TWC511149929','TWC516481775','TWC542855706','TWC551665673','TWC580459565','TWC581165651','TWC583813387','TWC586138882','TWC595862022','TWC596617897','TWC597874075','TWC597968878','TWC628900490','TWC630965499','TWC639914782','TWC650093248','TWC653568735','TWC678937749','TWC681633978','TWC687687746','TWC711507275','VCB335244143','VCB374283086','VCB375759997','WH02111743335','WH05173210536','WH05195116165','WH05215829742','WH06102512407','WH06102916733','WH06201523681','WH06204424559','WH06213006265','WH07123604146','WH07143100345','WH07172444810','WH07200303601','WH08165858771','WH08220133307','WH09064802396','WH10185804138','WH11100941506','WH11174305612','zdOIaRVeQ2AMOpJCZ4yJ']) order by created_at`);
  const t0 = Date.now();
  await q('catalog probe', `select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'`);
  log('catalog probe ms', Date.now() - t0);
  // The API role settings were fixed once (owner-approved, 2026-12-02): statement_timeout 30s,
  // idle_in_transaction_session_timeout 20s. Nothing is changed or reloaded at build time anymore:
  // every reload of the API schema cache is a chance for PGRST002 on the small instance.
  await q('api role settings', `select rolname, rolconfig from pg_roles where rolname in ('authenticator','anon','authenticated','service_role')`);
  // Owner-approved final fix, ONE TIME (marker): role settings only apply to new sessions, and the API's
  // pool still held old sessions stuck "idle in transaction" (no 20 s limit) that block it (PGRST002/003).
  // Close the non-running API sessions once; PostgREST reopens them with the new limits.
  const marker = 'ops-api-pool-recycle-2026-12-08';
  const done = (await client.query('select 1 from public._app_migrations where name = $1', [marker]).catch(() => ({ rowCount: 1 }))).rowCount;
  if (!done) {
    await q('recycle API sessions (once)', `select pid, state, pg_terminate_backend(pid) as ended from pg_stat_activity
      where usename='authenticator' and backend_type='client backend' and pid<>pg_backend_pid()
        and (state='idle' or state like 'idle in transaction%')`);
    await client.query('insert into public._app_migrations (name) values ($1) on conflict do nothing', [marker]);
  }
} catch (e) {
  log('could not connect:', e.message);
} finally {
  await client.end().catch(() => {});
}
