// 常見工作室名單：用來從商品名裡切出「工作室」那一段（lib/studio.ts）。
// 來源是 2026-12 全部商品裡「店家明確標出工作室」的三種寫法——無人島的 [工作室]、玩具站的「X 工作室」、
// 吉Toys 的「工作室_品名」——出現兩次以上才收。名單外的工作室仍會照開頭字詞的規則抽，所以不必天天維護。
// 「月亮」「重置」「無限列車」這類本身也是普通詞的名字刻意不收（會把品名切掉），一樣交給開頭字詞的規則。
// 一律小寫、全形轉半形；「|」分隔。

export const STUDIO_NAMES: string[] = `
24k|27獄|3a|52toys|5g|666撒旦|7stars|a corner|a new hope|a+|a+研究所|a-art|aa|aaxax|abc|abilu|absinthe|absurd
absurd studio 離譜|absurd離譜|ac|acg|acgn 02|acre|acy|ad alyn|ada|adamas|adam亞當|ads安德森|ae|aegis|aeterna|aether art
aether forge|aetheria|af|aftershock|ag|agc|agc藝界社|agem carve|aint production|airborne·lk|akatsuki|akatsuki曉
alano|alice21|all blue|all in|alphamax|am|amazing museum|amiami|amma|ane|anigame|anikingdom|animaniac
animester大漫匠|aniplex|anm|anni|an安|ao|aoa|aom|aom toys|ape planet|ape planet-studio gk猩球|apex|apm|apr|ar|arc
arcobaleno|arcobaleno(彩虹之子)|aria|aries force白羊座|ark|art spirits|artbox|artcast|ascend|asmus toys
asmus toys阿司馬玩具|ast|asterism|astralspirit 星靈|astralspirit星靈|atelier de konoha|att|au|aulnific|aura|auror|aurora
aurora極光|aw|ax|ays|az|azure|az艾助|a・dimension|b&w|ba|babeq toys|baby girl|baby face|baby house|baby sister|babybear|babyface|babygirl|badge(bg)
bagel貝果|ballball|bambi斑比鹿|bandai|bandai bn figure匠|bandai pb商店|banfo萬佛|barcode條形碼|bard|bb girl|bba|bbd|bbf
bbgirl|bbpink|bbs|bbsd|bbsd私定|bbw big beautiful woman|bds|bdsm|bearpanda|beast|beautiful chemistry|bei|belief
bellfine|ben|bfb|bff|bg|bga|bh|bid|bid toys|big feeler大觸|bigdog|biggest-man(bm)|bih|bihs|biubiu|biubiubiu|bk
bkn|bkn studio 比基尼|bkn比基尼|black and white(bw)|black dragon|black stone|black 小黑|blackhole|blackmeow studio黑咪社
blackwitchcreation(bwc)|black小黑|blank空白|blazer|blink|blitzway|blizzard|blizzard暴雪|blizzard暴雪遊戲|blooming
blooming lily|blue dragon|blue snail藍蝸牛|bluesnail|blush|bm彼夢|bond|boom|bos-brilliant object|boxqi盒氣|bp|bp黑珍珠|bq
br.黑玫瑰|brain hole|break|break wall|breakwall|brs 黑石|brs黑石|bruce|bt|bubble|bubblex|bubble泡泡|bud|buff|bunana
bunny cast|bus|bust|buster|butterfly effect|butterfly effect(be)|buu|bw|c2|c3|c4|c9|cai|cake-stuido|calbone
candy cloud|cao|cardgame|carvefacf|casmo|cast design|cdkey|ce|cedar|cerberus project|cgs恆金|cgs恒金|cgs綺羅|chaosdog
chasing dreams|cheese|cheese奶酪|cheng|chibi|chikara|chikara力量|chocobo陸行鳥|ciallo擴列|ciel indigo|circlemax|cit
civilization 文明|cl|claw|claw爪爪|claynel|climax|cll|clone克隆人|clouds|cm|coco|comic hero|comic hero 漫英|comic hero漫英
constantgold|continue|cookie|coolbear酷熊|cop|cor|cosh|cosmic creations朗宙|cosmiccreations朗宙|cosmo|cosmos
cosplay(cp)|courage|cousin brother|cpr|cpxx|cr|creation|crimson fox|cross|cross十字|crown皇冠|crystal lotus
crystal louts|ctbz|cub|cube|cupid|cute creators|cw|cx|cyancore青核|cybera|cybera賽博領域|cybera(賽博領域)|cyz次猿斬|d-yj
d.one|dada|dainty|damdam|damocles|dark horse|dark rose|dawn|dazzle|db|dbk|dbs|dd|dds|dds鍛刀社|deadman|deep
deepmyth|deep深度|dees|demon core|demonlord|demons|design coco|desk notes|devil惡魔社|dg|diamond鑽石|digaction
digibaby|digital monster|dirty pockets|dish|ditaishe|diva蒂瓦|divine domain|divine domain神域|dk|dkm|dk模玩|dlg|dm
dms造夢者|dmx|dnj|dod|dodomo|domi|done|dou|dp|dp9|dragon realm|dragonfrontier龍之邊境|dream boat|dream boat夢之船
dream doll|dream fly|dream fly(df)|dream hunter|dream realization|dreambox夢幻盒|dreamdoll|dreamdoll(dds)
dreammade|dreammaker|dreammaker dms造夢者|dreammaker studio造夢者|dreammaker(dms)|dreammaker(dms)造夢者
dreammaker(dms造夢者)|dreammaker造夢者|dreamshapers studio(drs)|dreamx|dream夢幻|dream造夢|drs|ds|dsy|dt|dtalon
dtalon production|du|ducktoys|duel soul|duel soul(ds)|dusk|dx|dxy|dy|d·one|e2|ea|easy revenge|ecchi|echo
echo(皮模鋪)|echoes|echo皮卡丘模型鋪子|echo皮卡丘模型鋪子(皮模鋪)|echo皮模鋪|eclipse art|ecy|ecy二次元|edge|eg|egg|egg阿蛋小作坊|el|element
elf|eluma|em|emo|endless flower|engineer|ensemble|ensoutoys|enterbay|eros|et|eusun|ev|eva伊娃|eve|evil|exe
exorcism|exorcism studio破魔|exorcism破魔|ez|f-n-s飛鳥社|f:nex|fa|fableform|face|facefunky|fairy|fairy 精靈屋|fairy精靈屋
faith|fallenangel(fa)|fanart|fancy art|fantasy|fantasy 幻想屋|fantasy幻想屋|fast|fat boy|fc|fd|femania collectibles
fertile soil沃土|ff|fiend|fiercely enter 狠狠鹿|fiercely enter狠狠鹿|fighting sprit|figurama石油場|fine nib筆尖兒|firefly
firefly螢火蟲|firework|first 4 figures|fishhead man魚頭人|fishhead魚頭人|fit|fivo|fix cast|fix cast (fc)|fix cast(fc)|fk
fl|flash閃耀|flawless|flow|fly|flying飛|flyleaf|fm|foc|fog|fondjoy|food chain|forging sword鍛劍|form fantasy
four cats|four horsemen四騎士|fox|fpt002|freedom|freedom自由|freeing|freewing studio飛翼社|freewing飛翼社|fries|fries薯條|ft
fujiko|fun toys|funday|funmodell|furyu|fuwafuwa|fws|fws 方文社|fws方文社|fxw|g.e.m|g5|gaia|gak|gak團隊|gal|galaxy
galaxy星河|game over|gap|gathering light拾光|gba|gball|gc|geisha瑰夏社|genesis|genius bee天才蜂|ggg|ggt|gg鬼谷|ghost幽靈
gifted creation|gifted creation (gc)|gifted creation gc|gifted creation(gc)|gigi|girl art|gjj|gjj過家家|gm|gnt
go figure|goat|goat toys|gogodu|golden head黃金頭|gong貢|good smile arts shanghai|good smile company|goods
goods(穀子)|gp|gps|grand|grand design|gravity toys|green tea|grey matter|grim|grindstone 礪風|gs|gsc|gta art|gtr
guanhua 觀化|guga|gugu|gugugaga|gulu|gulu gulu|gulugulu|gulugulu咕嚕咕嚕|guluplanet|gulu模玩|guwu|gy|gz|h.n|h2
hall of fame|halo|hamlet|hanabee|hanae|hanhan|hapi|happy cat|happy hour|happy life|hardcore硬殼|haruhi|hashira
hayaku|hb|hc|head light|hera|hera小院|hera赫拉|hero belief|hero goblin|hero's entrance|heroics|heroism|hertz
hertz赫茲|hess|hex|hex collectibles|hf|hfk|hgd骸骨蝶|hight king|hihi|hikari|hikari排球分部|hiken|hinami|hippo|hit face
hit face砸臉|hitface砸臉|hiya|hm|ho|hobby rangers|hobbysakura|hobbysakura hsk|holy grail|hookoo|hoooooly|hopdo toys
hormones|hot|hot toys|hotgirls|hottoys|hottoys(ht)|houseman|how cute|hp|hr|hs|ht|hudie|humanmade|hunter fan
hunter fan (hf)|hunter fan studio(hf)|hunter fan(hf)|huoyun|hw|hx|hxh|hxheng|hyperion|hyperlink|hyperspace|hz
héroe collectibles|i.w|iamok|ice|ice studio 冰屋|ice studio冰屋|icemouse冰鼠|ice冰屋|icy|icy冰屋|if|ill|ill 地下工廠|ill地下工廠
imagination|imagination(yy)|imagine|impression|inart|inart action|inception|infinite|infinity studio
infinity studio 開天|infinity開天|ins|iris|iron|iron studios|iu|iumu|iw|jack|jackie|jacksdo|jamma|jazn|jb|jbs 羈絆社
jbs羈絆社|jb精寶|jc|jd|jdm|jelly|jelly果凍|jfl|jh|ji|jiajie|jibei|jimei|jintian sunday|jjking|jkc|jl|jmy|jnd
jomatal集模堂|joy man toys jm009|joy station|joy toon|joytoon|joytoy|jp|jq|jr|jsc|juann|juhuncreate聚魂社
justice intentions|juxta films|juzi|juzi橘子|jw|jwi|jxk|k13|k2|k9|kadokawa|kage|kai|karasu|karasu collectibles
karma|katalyst催化劑|kawa design|kawaii|kazzilla|kb|kc|kd|kd collectibles|keyaki hobby|kg|kiko|killerbody
kintsukuroi creations|kipi|kirakira|kk|kking|kl|kod|koi|koishite|kok|koko|koko可可|kol|kora|koro koro|kp
krazy art|ks|kx 狂梟|kx狂梟|ky|kylin|l2模玩|laboo拉爆|labs(xxl)|lamina|lamzc|laputa|lark|lark雲中山雀|last sleep
last sleep(lsp)|last work|lazy|lazy cat|lazy cat大懶貓|lb|lc|lc大懶貓|ld|league|leave anite|leo|lg|lgy|li|lian利安
light team|lightning光芒|lijing荔景|limi|ling|ling hang|link|little witch|liu|lk|llk|lm|ln|loaden|loiter|loli works
lolikoo|lolikoo蘿莉控|lolita|lost boy|lost-boy|loulan樓蘭|love u|loveholic|lp|ls|ls-荔夏物語|lss|lt|ltra|luck moai|lucky
lume|lumin|luna|lunaria|lupacols|lure|lv.100 club|lx|lx6|ly|lycanthrope|lyra|lz|m3|m4|madao|madmuse|maga
magi arts|magiarts|magic|magic rabbit|magic robbit|mahakala大黑天|make zero|makou魔光|mam bo|man's viem 男友視角
man's viem(男友視角)|man's viem男友視角|man's view 男友視角|manhua|manzo|maoni|maoni貓膩|mar|mar模玩|masami kurumada|mask
masterpiece kinetic|max factory|mbb|md|mds|meat|mechahead|medicos|megahouse|meiga|melody|memory|meraki 美拉奇|mf
mg|mgl|mgl toys|mh|mi ji謎姬|midnight ark figures|miji謎姬|mikasa|mili|milk milk(mms)|milky|million|mim|miman
miman迷漫|mimo|mind|mindmaker|mine|mine 圖鑑補全|mine圖鑑補全|mint|mintboy薄荷糖|miqi|mira|miracle|miracle workshop
miraimira|miss|miumiu|miumiu studio(夢幻工作室)|miumiu夢幻|miwu|mixed beauty|miyabi|mj|mj atelier|mj漫匠|mko|ml|mmc
mmland|mmland喵喵島|mmmtoys|mms|mms718|mochi|mochi studio 麻薯|mochi studio麻糬|mochi studio麻薯|mochi麻薯|model power
model saints|modomodo|moe|mogu|moko|moku|momox|moonlit月下|moons|mosaico馬賽克|msn|mt|mt私定|mt私車|mu|murloc|muse|mw|mx
mxs|mx漫星|my|myethos|mystery|mysticalart|myth神話|mz|nanoform|nb|nbj|nc|neijuan|nekonest 靈貓|neon|nerissa|new age
new york|newborn|newborn新生|new’s|ng次世代|nico妮可|night wing|night wing studio 夜翼社|night wings
night wings studio 夜翼社|night wings夜翼社|night wing夜翼社|niku喵喵|nil|ninety seven|ninety seven(玖柒)|nini|ninja|ninja忍者
nirvana涅槃|niuzi|niuzi牛子|noc|nocturne|nocturne studio夜曲|nocturne夜曲|nomi|nora|notricks|notricks無名堂|nova|npc|ntr
ntwo|nv|ny|oct|octagrami|odd|odin|offart|og|og起源社|okk|okr|old time|oldtime|olgg|olo|omaha|omg|one|onemore ✖ yqy
onetoys|onew|ootd|openspace|opm|opps|orange art|orange cat|orig|origin|orz collectibles|otherwhere|ouch!|ow|p1s
p20|pa|pa create|pact|palm flame|palm flame studio燼手雕光|palm flame燼手雕光|pants power胖次發電|passion|pc|pchouse|pcs
pc小屋|pd|peace|peak|pearl|pencil box鉛筆盒|pepeho|perilous curve|pets|pg|phantom|phat!|phoenix|phoenix 不死鳥
phoenix不死鳥|piji否極|pill white|pineapple|pineapple菠蘿社|pink core|pink lady|pinkmango|pinksoul|pixel zone|pj
plastic soul塑魂|play|play toy|player|player 1|pocketpals|pocketpals口袋夥伴|poke|poker|polar bear|polarbear|pompon
pop.art|popmax|popo|powerclub|pp|ppap|present toys|present toys bk-006|prime 1|prime 1 (p1s)|prime 1 statue
prime 1 statue(p1s)|prime 1 studio|prime 1 studio(p1s)|prime 1(p1s)|prime1|prism|prisma wing|proof
prop to statue|prpr|psd|puff|puffgirl|pupu|pupu society pps 噗噗社|pupu society噗噗社|pure crush|pz|q-mon|qaq|qbl
qian|qk|qrz|queen art|queen studios|quesq|quiet art|quietart|qz|ra|rabbit ear|raccoon city|rainbow|ran dian
randian|raven|raven渡鴉|raving bunny|rcs|ready player 1|real|real creation|reborn|red diamond|red peach a
red rose|redstone紅石|red赤紅社|ren|reset|reset重置|restart|rf|rg|ribose|rich|ripple|rivera|rizz|ro|roaring wild|rob
rocket toys|roly star|rolystar|ronin浪人社|rostime|rp|rs|rua rua|ruby|rw|rx|ryu|rz|s3|s6|sa|sacred relic
sacred wing|saixy塞茜|sakura|sakura 櫻|sakuracore|sakura櫻|sakure moe|saoirse|saoirse自由之翼|sasa|sa·ye|sbs|scarlet緋夜
scarlet緋紅|scartlet緋夜|scorpion赤蠍|sculpting soul|scvioy|sd|sdz|seductive pose|sensei|senzii|senzii千記|senzii千記商行
senzubean|seren|sg|sgd|shadow|shadow moon|sheen光澤|sheep|shift up|shikigami式神|ship girl|shk|showhand|showmaker
shs|shy|sideshow|sign|siiri|silent|simple plan|simple plan(s.p.s)|singularity|siren|sk|skin|sky end天末|sky top
skye|skylar|skyline|skyrealm|skyrealm天境|sliversaint|sll studio-濕漉漉|smile 微笑|smile微笑|snow unity|soap|soar|soda
solarain|soq|sp|space realm|spellbook|spicy|spider|spira|spiral|spirit cat靈貓造物|spk|spk studio 黑桃k|spk黑桃k|spy|sq
square enix static arts|ss|ssc|ssf|ssr|ssr figure|sss|st|stand替身|star light|star man|star orbital|starengrave星刻
starexva|stargazer星凝|starlight|starry moon|starry moon atelier|still|storm collectibles|strange thief
strange thief(st)|sts|st定制|st定製|st訂製|succubi|sugar heart|sugar honey|summer|summer夏夏工坊|sun|sunrisepop|sup
super hero 超英|super hero超英|super punch|supercool|supermodel 超模|supermodel超模|superpunch|sure|surge|surge巨浪模玩
surreal|sweet|sweet cast|sword|sword heart|sws|sx|sxb|sy|sylph|t-lightron|t-one|t-rex|t1|take a nap|tam
tanoshii|tatakau|tbg|tbleague|tbs|tbs toybirds|tbs toybirds stuido|tc|tct糖超甜|td|tdr|tenitol tall|tenka|tensei
tes|tf|tg|tgl|th|th 天繪|the south|the space|thechosen|third eye|thistles and thorns荊棘|three|three percent
three sheep|threeartisan|threeartisan(ta)|threezero|thunder toys|thunder z|th天繪|time explore|time時光|timo|tiny
titan|titan forge|titan toys ty001|tk|tkf|tking toys|tmd|tms137|toc|toothfairy|top nova|top1|tor|toxic|toy
toy's my dream|toy's my dream(tmd)|toybirds(tbs)|toymie|toymie玩伴|toyouth致青春|toys evolution|toy’s my dream
tree tree|trieagles|trieagles(tes)|trigon|tron legacy|tsume|tsume art|tsume art(t社)|tsume ikigai|tsume(t社)|ttkx
tusk獠牙|ty|ty天元|tzt|u mai|u-king|ufo society|ufo society 不明協會|ufo society不明協會|ugg|ultra lab|uman|ume|underverse
unique|unique art|uno|usu|utopia|utopia烏托邦|uts|v6|v8|vanta atelier 梵塔|vanta atelier梵塔|velakiss|verycool
veyra維耶拉|vg|vgt|vic超會|vivi 造物|vivid維物主義|vivi造物|vk|vkend|vlad|vm|vn|void|volt|vs|vs搪膠模玩|vs模玩|vv|vyrta維爾塔|vzai
w-p-h玩品匯|wake|waku waku|wakuwaku|wanwu|war|warhead|warhead wh|warhead(wh)|watercress模玩|wave|wawa|wb
weara a design|weare a design|weartdoing|wh|whatever|whimsy奇妙社|white berry|white curse|white moon白月|windseeker
wing|wings|wings inc|wink|wjt|wm|wonder|wonder toys|wonderful works|wonderland|wormhole蟲洞|wow|woyo|wss|wula|ww
wx|w黑白畫映|x-plus|x-會社|x1art|x7|xbd|xdd|xd造物局|xf|xix·iii|xj|xjz|xo|xox|xoxo|xpic|xr|xtreme|xunfen|xx|xxl|xzone
yamcha|yami|ye|yezi|yh螢火|yi|yj|yl|ym|ymg|ym欲夢|yn|yohol|yohool|yoke|yolo|yolopark|yomi|yorha寄葉|youjia
young money|yoyo|yqy|ys scuipt|yt|yu|yumi|yumi figure|yums-collectors|yunikon|yy|yyds|yz|zany|zanyjoke|zayico
zed|zenkai|zero|zerozero|zg|zgjk toys|zh|zh整活|zm造夢|zn|zodiakos|zodiakos鑄刻|zoful|zoldyck|zoldyck zdk
zoldyck(zdk)|zone|zook|zook factory|zor|zoro|zq|zr|zuoban作伴|zx|zy|zzdd|zzz|∞ 無限|∞無限|一支梅|七里路|三星|上海光菱模型有限公司|下犯上
中二病|中動玩具|中發白|丸趣造物|乘風模玩|九州|亂舞|伍拾三|余震aftershock|作伴|作伴 zuoban|作伴zuoban|億獸|光塵|光子|光年|光影造物|光芒 lightning|克隆人|克隆人clone
克隆人工作室clone|八爪造物|六眼工坊|典藏館|冰屋|冰鼠|冰鼠 icemouse|冰鼠icemouse|冰鼠工造|凌月|凌霄|凜夜|凹凸panda|初見|別馬|利群|前錦|創世|創藝|加減|動感光波|動感啵啵|包郵社
匠星|十年百忍|十悠|十月梧桐|千值練|千墨|千本櫻工造|千鳥社|南瓜粥|博物志|卡哇伊|即刻|原子朋克|叁叁|叢刃|可藝模玩|台場|吉德|名場面|名鏡|名龍|吞時|否極|否極piji|否極pjip|吧唧バッジ
呆雞社daiji|咕咕|咕咕(gugu)|咖馬|咖馬come on|咖馬模玩|咪哆|咬合力|咬合力(biteforce)|品匠iron|品匠萌奇|哈基米|哈基米(ハキミ)|哈基米ハキミ|哈尼|啟原|啟晨|啟航|喵哩手辦屋
喵喵島|喵喵島 mmland|喵喵島mmland|喵嗚|喵屋|喵社|嘯鳴造物|四葉草|圓夢|圓火|地台社|地臺社|坐標|場景社scene club|塑夢|塵境|塵境 real world|塵境real world
塵境工作室 real world|境禾|墜夢|壽屋|夕空|夢川|夢工坊|夢幻|夢童|夢精靈|大有|大熊社|大熊社 dx|大熊社dx|大狗|大觸|大貓|大鵬|大黑天mahakala|天元|天元 ty|天元ty|天元工作室ty
天境skyrealm|天境工作室 skyrealm|天工燥物|天斧|天末sky end|天瀑|天空映像|天空映象|天繪|天翊|天虎|天蠍社|太陽模玩|奇想|奕悟|奶糖|如夢社|妍姬|妖木
妖狐社 kitsune statue|妖萌萌|妖靈造物|妙妙屋|妙音坊|妮可nico|子夜|宅急便|宇宙星star universe|宮作坊|宮作坊kyuu|寄葉yorha|小匙鎮|小叮噹模玩|小次郎|小浣熊|小火苗
小黑black|少女屋|少女社|尤物|尼機|山雨雲|巨浪|巨浪模玩|巫師模玩|巴洛克|布理|帷幕|幻塑|幻影yu|幻想屋|幻晝|幻獸工坊|幻獸工坊phantom beast|幻獸潮玩|幻獸造物局|幻裝社|幻造|庫洛可夫
廣寒|影之道|影實|影極|影法|影跡|御宅home|御宅人形|御風|德音|忍界|悠慢|抽象|拾憶|拾造坊|掠影|掰點什麽|整活|斬月|新生(newborn)|方水|方糖|易玩天開|星刻starengrave
星刻工作室 starengrave|星原|星期8|星火工坊|星獸域境|星琢|星穹工坊|星空|星糖|星耀|星靈|時光time|時光工作室 time|晨宇|暗星|暗王|暗王dark king|暴力熊|暴雪遊戲|替身
替身stand|最後時刻|月之石|月影殿|朗宙|朗宙cosmiccreations|木子|木葉|未央|末那末匠|末那魂燃|末那魂燃 ·“極”|朱雀zq|杰模|東方人型|柒月光合社|核玩coreplay|根號3|棉花堂|棘光
森嶼|森林兔|森絨坊|棱鏡|楓工作室 maple|楓焰|楓葉社|極core|極の境|極之番|極境|極致社|構野|樂見|模卡|模玩殿堂|模界霧都|模界霧都mj|模途|模還原|模靈工坊|橋屋|橋屋模玩|橘子|橘汽樂玩|機械之心
櫻|櫻sakura|櫻工作室 sakura|櫻工作室sakura|櫻狩造物|櫻花|次元造物|欲夢|欲夢 ym|毒瘤|水艦隊|池魚王|汪汪|汽水|沃土fertile soil|沃德發|沐瑤|泡泡工作室 bubble|泡泡糖
洗牌|洸珠|流風|浮光|海底撈月|海洋堂|液體|淩月|淺島雲|清禾|清顏|清風|渡鴉|渡鴉raven|滄元圖|滿杯|漆匠|漫匠|漫塔|漫奇|漫節奏|漫英|漫藏|漫話屋|漾漾|潮社|潮起|潮鳴|潮鳴chord
潮鳴工作室 chord|火影集結|灰姑娘|灼野|炒麵|烏托邦 utopia|烏托邦utopia|烏托邦工作室 utopia|無 wu|無名堂notricks|無名工作室 anonymous|無湮|無限|無限∞|無限男友
煙鬼|熾焰|燼jin|爐石|爪爪claw|牛子|物語|狡兔|獸魂塑造|玄機|玄機科技|玄石|王冠|玘璃|玩兔|玩制物|玩物|玩界|玩胖|玩貝|玫夏社|琉璃|琢象|瑤光|瑰夏社|璃月|異次元重工|瘋人|瘋巢cn
瘋巢x tok|白像庵|白兔糖|白噪音|白梔工作室 white flora|白鹿|百景屋|皇呱|皮樂中國|皮皮|盒氣工作室 boxqi|眼見喜|石油廠 figurama|破防|破魔|砸臉|硬殼|磐石|礪像|神官
神話myth|神隱|神龕|福丸fuwan|禱告dogod|禾夏社|私定|稻草人|竭氪|笠卉|第七班|筋斗雲|篝火|粉蘑菇|粉蝶設計組|精寶jb|精志|糖心|糯糯|紅石redstone|紅葉|紉光社|素造|紫藤花社
絨絨pompon|絲歌|綠藻頭|緋夜|緋夜 scarlet|緋夜scarlet|緋夜工作室 scarlet|緋戲|緋櫻社|織夢|繪憶|繪漫|缺氧|罐罐一罐|美姬娃娃 maggie doll|羚邦|羚邦medialink|羽
老a|聖主|聖地|聚魂社|肆皇殿|肉龍|腦洞|自由之翼 saoirse|至高天|舉袖為雲|舞娘|良辰|良辰lc|花の殼|花殼|荒魘|荔夏物語|萌力星球|萌妹|萌新|萌玩屋|萌芽象|萌萌匠|萌造局|萬蘢堂|萬象|薄荷糖
薄荷糖mintboy|藍蝸牛|藏道模型|藝境|藝巢|蘑法造物|虎賁|虛極工坊|虛殛工坊|蝸之殼|融幻模玩|螢夢|螢火|螢火蟲firefly|裏次元|西西里|角川拼裝|觸手|謎姬 mi ji|豹子a|貓膩|財喵|賽匠
賽匠工作室 saniyahforge|赤蠍 scorpion|赫拉hera|赫茲hertz|超畫|超級乖|超級達摩superdaruma|趣創社|趣物堂|跳跳堂|輻光|辰炎|迴響|迷因|迷圖|迷漫miman|迷途|逆刃
逆轉|逆轉藝術|逗寶|造夢|造夢坊|造星工作室 star-making|造極|造物館|達卜紐|酷熊 coolbear|重機形|重甲犀牛|重置 reset|野ye|野獸國|金塔馬|金山|金灣文旅公司|金運|銅雀
鍛劍forging sword|鐵幕|鐵騎士|鑄刻|鑄刻zodiakos|鑽石|閃耀flash|閃耀工作室flash|開天|阿喵畫社|阿波羅|阿發|隱忍|雅刻|集夢|集模堂|集模堂 jomatal|集模堂jomatal
集美|集美殿堂|雲台屋|雲夢|雲逸|雲鏡|雲雨|雲頂摘星|雷昊刻嶼|雷海冰豆|霓昀|霸權社|靈妍|靈島|靈沁|靈犀工坊|靈韻|風のemoji|風來城|風暴|風痕|風見kazami|飛人社|飛升|飛社長模玩工坊|飛象|餅餅
餘震|餘震aftershock|駭客|騎士聯盟|鬼谷|魂殿|魂漫|魔光|魔我帳本|魔我賬本|魔玩社|魔風|魚骨頭|鯊魚辣肉老師|鳴動|鳴寶|鶴影 hy|鹹但|鹿鳴世界|麟瀧|麥麥|麥麥(mm)|黃蜂|黑獅|黑玫瑰|黑珍珠
黑白畫映|黑白畫映b&w|黑蓮|黑蟻|默岩|龍之邊境工作室dragonfrontier|龍喵|龍精石|龍虎
`.split(/[|\n]/).filter(Boolean);

// 同一家工作室的中英文名（「ZH整活」「ZH Studio」「整活工作室」是同一家），格式「甲=乙」。
// 同樣由店家自己並列兩種寫法的商品名統計而來
export const STUDIO_ALIASES: string[][] = `
black=小黑|mmland=喵喵島|geisha=瑰夏社|piji=否極|fc=fix cast|miumiu=夢幻|ill=地下工廠|mochi=麻薯|chikara=力量|ty=天元|niuzi=牛子
hit face=砸臉|hera=赫拉|az=艾助|jomatal=集模堂|super hero=超英|dms=造夢者|zdk=zoldyck|ハキミ=哈基米|time=時光|zh=整活|p1s=prime 1
genius bee=天才蜂|mahakala=大黑天|absurd=離譜|sakura=櫻|astralspirit=星靈|raven=渡鴉|exorcism=破魔|skyrealm=天境|fws=方文社
hertz=赫茲|iron=品匠|utopia=烏托邦|reset=重置|cheese=奶酪|hottoys=ht|tbs=toybirds|ice=冰屋|ninety seven=玖柒|miman=迷漫|maoni=貓膩
dreammaker=造夢者|ufo society=不明協會|stand=替身|cross=十字|freewing=飛翼社|senzii=千記商行|th=天繪|clone=克隆人|scarlet=緋夜|egg=阿蛋小作坊
scorpion=赤蠍|man's viem=男友視角|starengrave=星刻|fantasy=幻想屋|mi ji=謎姬|firefly=螢火蟲|lc=良辰|bkn=比基尼|flash=閃耀|ym=欲夢
bubble=泡泡|phoenix=不死鳥|brs=黑石|imagination=yy|night wings=夜翼社|newborn=新生|real world=塵境|infinity=開天
st=strange thief|chocobo=陸行鳥|mj=漫匠|hf=hunter fan|plastic soul=塑魂|saoirse=自由之翼|fairy=精靈屋|dragonfrontier=龍之邊境
aftershock=余震|palm flame=燼手雕光|zodiakos=鑄刻|cosmiccreations=朗宙|ninja=忍者|redstone=紅石|tmd=toy's my dream|goods=穀子
come on=咖馬|icemouse=冰鼠|fishhead=魚頭人|meraki=美拉奇|night wing=夜翼社|zuoban=作伴|aftershock=餘震|big feeler=大觸
be=butterfly effect|lightning=光芒|p1s=prime 1 statue|fiercely enter=狠狠鹿|chord=潮鳴|gc=gifted creation|hardcore=硬殼
notricks=無名堂|forging sword=鍛劍|fine nib=筆尖兒|mintboy=薄荷糖|smile=微笑|dx=大熊社|deep=深度|akatsuki=曉|home=御宅|claw=爪爪
coolbear=酷熊|dms=dreammaker|echo=皮模鋪|vanta atelier=梵塔|eva=伊娃|jbs=羈絆社|dream=夢幻|ronin=浪人社|mochi=麻糬|boxqi=盒氣|bm=彼夢
comic hero=漫英|supermodel=超模|maple=楓|lark=雲中山雀|blizzard=暴雪|pocketpals=口袋夥伴|biteforce=咬合力|ta=threeartisan
panda=凹凸|jb=精寶|black and white=bw|yorha=寄葉|gg=鬼谷|gathering light=拾光|gulugulu=咕嚕咕嚕|nekonest=靈貓|dream boat=夢之船
sky end=天末|nico=妮可|blackmeow=黑咪社|dreamshapers=drs|fertile soil=沃土|nocturne=夜曲|yungu=雲谷|animester=大漫匠|yh=螢火
ads=安德森|kx=狂梟|blizzard=暴雪遊戲|loulan=樓蘭|echo=皮卡丘模型鋪子|anonymous=無名|sheen=光澤|spirit cat=靈貓造物|goods=谷子|kyuu=宮作坊
ghost=幽靈|crown=皇冠|scene club=場景社|devil=惡魔社|laboo=拉爆|cn=瘋巢|galaxy=星河|mj=模界霧都|pineapple=菠蘿社|bp=黑珍珠|surge=巨浪模玩
aries force=白羊座|cyz=次猿斬|df=dream fly|nirvana=涅槃|kitsune statue=妖狐社|diamond=鑽石|figurama=石油場|restart=重啟|dogod=禱告
biggest-man=bm|icemouse=冰鼠工造|toymie=玩伴|diva=蒂瓦|juhuncreate=聚魂社|lg=亮哥|dark king=暗王|tusk=獠牙|fibonacci=斐波
aurora=極光|pencil box=鉛筆盒|whimsy=奇妙社|divine domain=神域|saixy=塞茜|light team=輕型小組|w-p-h=玩品匯|one snow=一雪
fishhead man=魚頭人|scartlet=緋夜|phantom beast=幻獸工坊|saniyahforge=賽匠|dds=鍛刀社|fibonacci=婓波|lian=利安|sll=濕漉漉|vic=超會
666=撒旦|yu=幻影|pants power=胖次發電|coreplay=核玩|cosmic creations=朗宙|icy=冰屋|dds=dreamdoll|fa=fallenangel
golden head=黃金頭|agc=藝界社|w=黑白畫映|stargazer=星凝|bagel=貝果|labs=xxl|sakura=櫻花|gjj=過家家|ds=duel soul|veyra=維耶拉
bambi=斑比鹿|lc=大懶貓|wish=許願|daiji=呆雞社|3000=叁仟|xd=造物局|zq=朱雀|summer=夏夏工坊|figurama=石油廠|an=安|toyouth=致青春|lolikoo=蘿莉控
thistles and thorns=荊棘|milk milk=mms|venus=啟明|pjip=否極|hy=鶴影|og=起源社|guanhua=觀化|cyancore=青核|lijing=荔景|jin=燼
hgd=骸骨蝶|discovery dream=探夢|wormhole=蟲洞|vyrta=維爾塔|mm=麥麥|fist=拳頭|gong=貢|four horsemen=四騎士|fws=芳文社|cgs=綺羅|abyss=深淵
dxy=丁香魚|f-n-s=飛鳥社|pupu society pps=噗噗社|miji=謎姬|gugu=咕咕|ls=荔夏物語|senzii=千記|temple=騎士聯盟|barcode=條形碼
pupu society=噗噗社|covert star=藏星|blood night=血夜|tes=trieagles|heroics=貓火|man's view=男友視角|sculpting soul=塑魂工坊
phoenix=火鳳|ashes=灰燼|cgs=恆金|core=極|vivid=維物主義|lemon=拉夢|scarlet=緋紅|ecy=二次元|ye=野|niku=喵喵|rich park=富饒的樂園|kazami=風見
gsc=良笑|star-making=造星|cheese=茄子|fuwan=福丸|poke=破殼|civilization=文明|eamoon toys=藝鳴模玩|monlu=夢露|venus=維納斯|votum=縛願
purgatory=煉獄|asmus toys=阿司馬玩具|blackwitchcreation=bwc|huoyun=火雲|lync=靈刻|banfo=萬佛|medialink=羚邦|badge=bg|masa=瑪莎
mx=漫星|buri=布理|cgs=恒金|br=黑玫瑰|bonfire=篝火|cyz=次元斬|vs=搪膠模玩|lazy cat=大懶貓|blank=空白|wanneng toys=腕能|katalyst=催化劑
ng=次世代|koko=可可|gukurakuin=極樂院|blue snail=藍蝸牛|fireworks=煙花社|elbaph=艾爾巴夫|maggie doll=美姬娃娃|hitface=砸臉|bl=黑光
sculpting soul=鑄魂|hikari=排球分部|nap camp=眠眠谷鋪|meow7=喵奇妙妙屋|jelly=果凍|ins=墨影|shikigami=式神|emoji=風の|ciallo=擴列
seagull=海鷗|fantasy player=絕想玩家聯盟|toybirds=鳥爲食玩|cybera=賽博領域|ink=墨影|hera=小院|atompunk=原子朋克|dream=夢想|white moon=白月
wonder=玩得|superdaruma=超級達摩|happylife=快樂生活|arcobaleno=彩虹之子|moreno=默岩|last sleep=lsp|x tok=瘋巢|warhead=wh
iron curtain=鐵幕|s.p.s=simple plan|a=豹子|moonlit=月下|pompon=絨絨|makou=魔光|stone=石頭|pd=魔玩社|freedom=自由|lt=輕型小組|red=赤紅社
star universe=宇宙星|dreammaker dms=造夢者|bandai bn figure=匠|fayek=緋刻|eve=夏娃|fumous=未名|mosaico=馬賽克|adam=亞當|nova=星刻
grindstone=礪風|cloudlslet=雲嶼|lotuslan=樓蘭|tct=糖超甜|white flora=白梔|fries=薯條|real wrold=塵境|a+=a+研究所|sakura=櫻花
wh=warhead|hsk=hobbysakura|tsume=t社|tsume art=tsume
`.split(/[|\n]/).filter(Boolean).map((pair) => pair.split("="));
