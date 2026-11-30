---
title: MygramDB スナップショットとダンプ復旧
description: MygramDB のダンプを安全に保存、検証、復元する方法。起動時復元、出所確認、形式互換性、復元時のメモリ上限を説明します。
---

# スナップショットとダンプ復旧

## ダンプに含まれるもの

ダンプは、MygramDB がインデックス化したデータ、設定の互換性メタデータ、レプリケーション位置をバイナリで保存した復旧用ファイルです。MySQL 自体のバックアップではありません。MySQL のバックアップと binlog は別に保持してください。

<DocDiagram name="persistence-cycle" alt="メモリ上のインデックス、ドキュメントストア、現在の GTID 位置は、一時ファイルへの書き込みと rename を経て、ディスク上のスナップショットファイルにまとめて保存されます。復旧では DUMP LOAD の後、保存済み GTID から binlog を再適用します。WAL は持ちません。" />

`DUMP SAVE` は常に現行のダンプ形式で書き出します。読み込み側は形式 1 と形式 2 を受け付けます。互換性メタデータの版が 1 のダンプも読み込めます。現行のメタデータには MySQL のソースサーバー UUID も記録されます。未対応の新しい形式は拒否されます。

対応している古い形式のダンプは引き続き復元できます。旧形式の `header_size=0` も認識します。ソース UUID を記録していないダンプはソース不明として受け付けますが、記録された UUID が実行中のソースと異なる場合は拒否します。ポスティングリストのバイト順が判別できない旧形式のダンプは読み込めません。

## ダンプを保存する

```mygram
DUMP SAVE
DUMP SAVE /var/lib/mygramdb/dumps/before-maintenance.dmp
```

`DUMP SAVE` に `--with-stats` オプションはありません。このフラグを含むコマンドは無効です。

`DUMP SAVE` はバックグラウンド処理を開始し、すぐに `OK DUMP_STARTED <filepath>` を返します。これは保存完了を意味しません。

1. `DUMP STATUS` が `COMPLETED` か `FAILED` を示すまで確認します。
2. `COMPLETED` なら `result_filepath` を確認し、`DUMP VERIFY` で検証してからファイルを使います。
3. `FAILED` なら `error` を調べ、そのファイルを復旧に使わないでください。

`SYNC`、`DUMP LOAD`、`OPTIMIZE`、定期ダンプは保存と同時に実行できません。`DUMP SAVE` は開始前に次の条件を上から順に確認し、最初に該当したエラーを返します。

| 条件 | レスポンス |
| --- | --- |
| `SYNC` が実行中（自動初期ロードの試行を含む） | `ERROR 4011 Cannot <operation> while SYNC is in progress for tables: <names>` |
| `DUMP LOAD` が実行中 | `ERROR 6030 Cannot save dump while DUMP LOAD is in progress. Please wait for load to complete.` |
| 初期ロードを終えていないテーブルがある | `ERROR 6029 Cannot save dump before every table has completed its initial load. Please wait for SYNC to complete.` |
| `OPTIMIZE`、別の `DUMP SAVE`、定期ダンプが操作枠を使用中 | `ERROR 6030 Cannot save dump while <operation> is in progress` |
| レプリケーションが有効で、GTID 位置がまだない | `ERROR 6029 Cannot save dump without GTID position. Please run SYNC command first to establish initial position.` |

管理トークンを設定していない場合は、`mygram-cli --wait-ready DUMP SAVE <path>` を使うとサーバーのロード中や未準備の応答を再試行し、初期ロードの完了を待てます。`api.admin_token` を設定している場合は、まず `mygram-cli --wait-ready INFO` で準備完了を待ってから、認証済みの同じ接続で `AUTH` と `DUMP SAVE <path>` を送ってください。デフォルトの再試行回数は 100 回です。`--retry N` で有限の回数に変更でき、使い切っても準備が完了しない場合は非ゼロで終了します。

保存時は、一貫した GTID を記録するために、動作中のレプリケーションリーダーを停止してドレインし、終了後に再開します。操作前から手動停止中だったリーダーは停止したままです。

ファイルを書き出す前に、`DUMP SAVE` は復元時の上限を現在のデータへ適用します。主キー、フィルタ値、テキストフィールドが大きすぎる場合と、`dump.restore_memory_budget_mb` を超えるデータになる場合は拒否します。そのため、`DUMP STATUS` が `COMPLETED` を示したダンプが、復元時の厳しい検査で拒否されることはありません。`DUMP SAVE .` は、`.` がダンプディレクトリ自体を指し、その配下のファイルにならないため拒否されます。

保存中も検索は継続しますが、ダンプが大きいと MySQL への追従が遅れることがあります。

制御文字を含むダンプパスは拒否され、`DUMP SAVE` と `DUMP LOAD` の応答にパス中の制御文字は出力されません。書き込みには一時ファイルを使い、rename で確定します。POSIX では atomic rename の前にファイルを fsync します。V2 ではエンコード済みセクションごとに 4 GiB の上限があり、`DUMP SAVE` はこの形式上限を超えるデータを拒否します。

```mygram
DUMP SAVE .
```

このコマンドは拒否されます。`dump.dir` の配下にファイル名を指定してください。

## 復元前に検証して確認する

```mygram
DUMP VERIFY /var/lib/mygramdb/dumps/mygramdb.dmp
DUMP INFO /var/lib/mygramdb/dumps/mygramdb.dmp
```

`DUMP VERIFY` は稼働中のデータを変更せずにファイルとセクションの整合性を検証します。`DUMP INFO` は形式、GTID、テーブル数、フラグ、サイズ、作成時刻を表示します。手動復元の前に対象ファイルを検証してください。ただし、整合性が正しくても、現在の MySQL ソースに対応するファイルとは限りません。

形式 2 のダンプでは、検証時にファイルとセクションの CRC をストリーム処理し、必須の CRC フラグがないヘッダーを拒否します。また、`dump.restore_max_section_mb` を超えるセクションも拒否します。復元では、稼働中のテーブルを置き換える前に、`dump.restore_memory_budget_mb` の範囲でデータをステージングします。デフォルトは、エンコード済みセクションごとに 2048 MiB、ステージングメモリの合計に 4096 MiB です。ホストの容量と信頼できる最大ダンプに合わせて両方を設定してください。上限による拒否は、無制限のメモリ確保からプロセスを守ります。

## 手動で復元する

```mygram
DUMP VERIFY mygramdb.dmp
DUMP INFO mygramdb.dmp
DUMP LOAD mygramdb.dmp
```

`DUMP LOAD` は稼働中のインデックスとドキュメントストアを置き換えます。置き換える前に、ファイル全体を読み込んで検査します。

<DocDiagram name="dump-load-sequence" alt="DUMP LOAD は、SYNC の実行中は 4011、OPTIMIZE、DUMP SAVE、別の DUMP LOAD の実行中は 6030 で拒否されます。それ以外はレプリケーションを停止してドレインし、その間のテーブル読み取りは 6028 を返します。続いてファイル全体を読み込んで検査します。検査に失敗すると何も置き換えず、レプリケーションを元に戻してエラーを返します。検査を通ると、読み込んだ GTID の設定、クエリキャッシュの消去、検索統計の再構築、全テーブルの初期化済み化を行ってからレプリケーションを再開します。再開に失敗した場合、復元したデータは適用済みのままレプリケーション停止の状態で応答を続け、readiness は not_ready になります。成功すると OK LOADED を返します。" />

次のダンプは拒否されます。インデックス対象テーブルの互換性設定が異なるもの、MySQL の host、port、database が設定済みソースと異なるもの、記録されたソース UUID が実行中のソースと異なるものです。ソース UUID を記録していないダンプはソース不明として受け付けます。空でないレプリケーション位置を、GTID を持たないダンプで置き換えることもできません。

## 起動時に復元する

`dump.load_on_startup: true` を設定すると、起動時に `dump.dir/default_filename` のファイルだけを復元します。

```yaml
dump:
  dir: /var/lib/mygramdb/dumps
  default_filename: mygramdb.dmp
  load_on_startup: true
  restore_memory_budget_mb: 4096
  restore_max_section_mb: 2048
```

レプリケーションを有効にして `dump.load_on_startup: true` を使う場合、`replication.start_from: snapshot` が必要です。`latest` と `gtid=...` はダンプの GTID を無視するため、設定検証で拒否されます。また、起動時ダンプには GTID が必要です。

起動時には設定済み MySQL ソースを確認し、ダンプのテーブル互換性、host、port、database、ソース UUID、GTID を検証します。ソース UUID を記録していない起動時ダンプはソース不明として受け付けますが、記録された UUID が異なる場合は拒否します。検証に成功すると、リスナーを開く前にダンプを復元してテーブルを初期化済みにします。レプリケーションが有効な場合は、TCP ポートをバインドした後、TCP サーバーが接続を受け付ける前、かつ HTTP リスナーを開く前に、ダンプの GTID からソースの現在位置まで追従します。この追従は最大 60 秒待ち、その間に接続した TCP クライアントは拒否されず待たされます。

<DocDiagram name="startup-initial-index" alt="起動時にサーバーはソースとテーブルを確認します。dump.load_on_startup を指定していれば dump.dir/default_filename を復元し、このソースのダンプとして有効なら保存済み GTID から binlog を最大 60 秒再生します。追いつけない場合は not_ready になりますが、復元したデータで応答します。ダンプを復元しなかった場合はデータのないままリスナーを開きます。auto_initial_snapshot が true か、要求した起動時ダンプを復元できなかった場合は、未初期化のテーブルを SYNC で 1 つずつバックグラウンドから読み込みます。読み込むまで、そのテーブルの読み取りは 6029 を返します。" />

デフォルトのファイルがない、破損している、互換性がない、別のソースから作られた、または検証できない場合、MygramDB は起動時復元の失敗をログに残し、図のバックグラウンドロードに切り替えます。この場合はダンプを調査してください。MySQL に全表読み取りの負荷がかかります。再試行の仕組みと、自動ロードがテーブルを断念した場合の扱いは [SYNC コマンド](/ja/docs/sync-command) を参照してください。

起動時のダンプ復元に成功した後で binlog リーダーの開始に失敗した場合、MygramDB は復元済みデータを提供し続け、レプリケーションを停止したまま readiness を false にします。復元済みダンプがない場合の同じ開始失敗は致命的です。

追従に失敗した場合、MygramDB は起動を中断せずにリーダーを停止します。トラフィックを流す前にレプリケーションエラーを確認してください。

## 保持と保管

```yaml
dump:
  interval_sec: 600
  retain: 3
```

`dump.retain` は 1～100 ファイルを受け付け、デフォルトは 3 です。定期ダンプには時刻付きの `auto_*.dmp` という名前が付き、保持数を超えた古い自動ファイルだけが削除されます。定期ダンプは、設定されたすべてのテーブルの初期ロードが完了するまで待機します。手動の `DUMP SAVE` ファイルは保持処理で削除されません。ダンプにはインデックス化した内容と接続メタデータが含まれるため、アクセスを制限し、保護されたストレージに置き、隔離環境で復元を試してください。

## トラブルシューティング

| 状況 | 対処 |
| --- | --- |
| CRC 不一致または切り詰めエラー | 読み込まないでください。別の検証済みコピーを使い、保存先や転送経路を調べます。 |
| 未対応の形式 | その形式を読める MygramDB を使うか、互換性のあるダンプを選びます。 |
| ソースまたは UUID が不一致 | 強制しないでください。設定済みソースのダンプを使うか、復旧前に意図的に設定を変更して再起動します。 |
| 復元上限を超えた | ファイルを検証し、十分なメモリを用意してから設定上限を上げます。 |
| 復元成功後も readiness が false | `/health/ready` または `INFO` のレプリケーションエラーを確認します。データは入っていますが、レプリケーションの修復が必要です。 |

## 関連項目

- [運用](/ja/docs/operations)
- [レプリケーション管理](/ja/docs/replication-management)
- [SYNC コマンド](/ja/docs/sync-command)
