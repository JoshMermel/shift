#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <numeric>
#include <queue>
#include <random>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

using namespace std;

static const int DR[4] = {-1, 1, 0, 0};
static const int DC[4] = {0, 0, -1, 1};
static const char DCH[4] = {'U', 'D', 'L', 'R'};

struct Spec {
    int id;
    string mode; // "classic" | "ice"
    string slug;
    string name;
    string subtitle;
    int w;
    vector<int> color_counts; // e.g., {1,1,1} + neutral, or {1,1,1,1}, or {4}, or {1,1}
    int n_neutral;            // 0 or 1
    int min_blocks;
    int max_blocks;
    int max_inert;
    vector<int> opt_wave; // 100 levels
    int search_trials;
    int bfs_state_cap;
};

struct Cand {
    int w = 0, n_pawns = 0, n_colored = 0, n_neutral = 0;
    vector<int> walls;
    array<int, 5> colors{};
    array<int, 5> start_pos{};
    array<int, 5> goal_pos{};
    int opt = 0;
    string sol;
    int n_paths = 0, first_opt = 0, special_hits = 0, open_goals = 0;
    int detour = 0, unpark = 0, brake = 0, barrier = 0, inert = 0;
    double avg_br = 1.0, score = -1e9;
    uint64_t canon_hash = 0, wall_hash = 0;
};

// Up to 7x7 (49 cells -> 6 bits per pawn, up to 5 pawns = 30 bits in uint32_t!)
static inline uint32_t pack6(const array<int, 5>& pos, int n, const vector<pair<int, int>>& groups) {
    array<int, 5> tmp = pos;
    for (auto [l, r] : groups) {
        if (r - l > 1) sort(tmp.begin() + l, tmp.begin() + r);
    }
    uint32_t s = 0;
    for (int i = 0; i < n; ++i) s |= (uint32_t(tmp[i]) << (6 * i));
    return s;
}

static inline void unpack6(uint32_t s, int n, array<int, 5>& pos) {
    for (int i = 0; i < n; ++i) pos[i] = int((s >> (6 * i)) & 63u);
}

static bool is_clean_layout(int w, const vector<uint8_t>& walls) {
    int n = w * w, total = 0, st = -1;
    for (int i = 0; i < n; ++i) if (!walls[i]) { total++; if (st == -1) st = i; }
    if (st == -1) return false;
    vector<uint8_t> vis(n, 0);
    queue<int> q; vis[st] = 1; q.push(st);
    int cnt = 1;
    while (!q.empty()) {
        int u = q.front(); q.pop();
        int r = u / w, c = u % w;
        for (int d = 0; d < 4; ++d) {
            int nr = r + DR[d], nc = c + DC[d];
            if (nr >= 0 && nr < w && nc >= 0 && nc < w) {
                int v = nr * w + nc;
                if (!walls[v] && !vis[v]) { vis[v] = 1; cnt++; q.push(v); }
            }
        }
    }
    if (cnt != total) return false;
    int deg1 = 0;
    for (int i = 0; i < n; ++i) {
        if (walls[i]) continue;
        int r = i / w, c = i % w, deg = 0;
        for (int d = 0; d < 4; ++d) {
            int nr = r + DR[d], nc = c + DC[d];
            if (nr >= 0 && nr < w && nc >= 0 && nc < w && !walls[nr * w + nc]) deg++;
        }
        if (deg <= 1) deg1++;
    }
    return deg1 <= (w <= 5 ? 2 : 3);
}

struct StepRes {
    uint32_t next_state;
    int special_hit;
    int moved_cnt;
    int blocked_cnt;
    int total_slid;
};

static StepRes do_step(bool is_ice, int w, int n_pawns, int bumper_idx,
                       const vector<pair<int, int>>& groups,
                       const vector<uint8_t>& walls, uint32_t s, int dir,
                       vector<uint8_t>* traversed = nullptr, vector<uint8_t>* bumped = nullptr) {
    array<int, 5> pos{};
    unpack6(s, n_pawns, pos);
    int dr = DR[dir], dc = DC[dir];
    array<int, 5> order;
    for (int i = 0; i < n_pawns; ++i) order[i] = i;
    sort(order.begin(), order.begin() + n_pawns, [&](int a, int b) {
        return ((pos[a] / w) * dr + (pos[a] % w) * dc) > ((pos[b] / w) * dr + (pos[b] % w) * dc);
    });

    array<int, 5> npos{};
    int occ_cell[5], occ_owner[5], n_occ = 0;
    auto find_occ = [&](int cell) {
        for (int k = 0; k < n_occ; ++k) if (occ_cell[k] == cell) return occ_owner[k];
        return -1;
    };

    StepRes res{0, 0, 0, 0, 0};
    for (int k = 0; k < n_pawns; ++k) {
        int i = order[k];
        int r = pos[i] / w, c = pos[i] % w;
        if (traversed) (*traversed)[pos[i]] = 1;
        int slid = 0;
        if (is_ice) {
            while (true) {
                int nr = r + dr, nc = c + dc;
                if (nr < 0 || nr >= w || nc < 0 || nc >= w) break;
                int np = nr * w + nc;
                if (walls[np]) { if (bumped) (*bumped)[np] = 1; break; }
                int own = find_occ(np);
                if (own != -1) {
                    if (bumper_idx < 0 || i == bumper_idx || own == bumper_idx) res.special_hit = 1;
                    break;
                }
                r = nr; c = nc; slid++;
                if (traversed) (*traversed)[np] = 1;
            }
        } else {
            int nr = r + dr, nc = c + dc;
            if (nr >= 0 && nr < w && nc >= 0 && nc < w) {
                int np = nr * w + nc;
                if (walls[np]) {
                    if (bumped) (*bumped)[np] = 1;
                } else {
                    int own = find_occ(np);
                    if (own != -1) {
                        if (bumper_idx < 0 || i == bumper_idx || own == bumper_idx) res.special_hit = 1;
                    } else {
                        r = nr; c = nc; slid = 1;
                        if (traversed) (*traversed)[np] = 1;
                    }
                }
            }
        }
        int fp = r * w + c;
        npos[i] = fp;
        occ_cell[n_occ] = fp;
        occ_owner[n_occ] = i;
        n_occ++;
        if (slid > 0) { res.moved_cnt++; res.total_slid += slid; } else res.blocked_cnt++;
    }
    res.next_state = pack6(npos, n_pawns, groups);
    return res;
}

static int min_manh(int w, int n_colored, const vector<pair<int, int>>& colored_groups,
                    const array<int, 5>& goal_pos, uint32_t s) {
    array<int, 5> pos{};
    unpack6(s, n_colored, pos);
    int total = 0;
    for (auto [l, r] : colored_groups) {
        int k = r - l;
        if (k == 1) {
            total += abs(pos[l] / w - goal_pos[l] / w) + abs(pos[l] % w - goal_pos[l] % w);
        } else {
            array<int, 5> perm;
            for (int i = 0; i < k; ++i) perm[i] = i;
            int best = 1e9;
            do {
                int sum = 0;
                for (int i = 0; i < k; ++i) {
                    int p = pos[l + i], g = goal_pos[l + perm[i]];
                    sum += abs(p / w - g / w) + abs(p % w - g % w);
                }
                if (sum < best) best = sum;
            } while (next_permutation(perm.begin(), perm.begin() + k));
            total += best;
        }
    }
    return total;
}

static int count_seated(int n_colored, const vector<pair<int, int>>& colored_groups,
                        const array<int, 5>& goal_pos, uint32_t s) {
    array<int, 5> pos{};
    unpack6(s, n_colored, pos);
    int cnt = 0;
    for (auto [l, r] : colored_groups) {
        uint64_t gmask = 0;
        for (int i = l; i < r; ++i) gmask |= (1ULL << goal_pos[i]);
        for (int i = l; i < r; ++i) if (gmask & (1ULL << pos[i])) cnt++;
    }
    return cnt;
}

static int bfs_dist_colored(bool is_ice, int w, int n_pawns, int n_colored, int bumper_idx,
                            const vector<pair<int, int>>& groups, const vector<uint8_t>& walls,
                            uint32_t start, uint32_t goal_ck, int max_depth, int max_nodes = 35000) {
    uint32_t cmask = (1u << (6 * n_colored)) - 1u;
    if ((start & cmask) == goal_ck) return 0;
    unordered_map<uint32_t, int> dist;
    dist.reserve(2048);
    queue<uint32_t> q;
    dist[start] = 0; q.push(start);
    while (!q.empty() && (int)dist.size() < max_nodes) {
        uint32_t u = q.front(); q.pop();
        int d = dist[u];
        if (d >= max_depth) continue;
        for (int dir = 0; dir < 4; ++dir) {
            uint32_t v = do_step(is_ice, w, n_pawns, bumper_idx, groups, walls, u, dir).next_state;
            if ((v & cmask) == goal_ck) return d + 1;
            if (!dist.count(v)) { dist[v] = d + 1; q.push(v); }
        }
    }
    return -1;
}

static uint64_t hash_bytes(const vector<uint8_t>& v) {
    uint64_t h = 14695981039346656037ULL;
    for (uint8_t b : v) { h ^= b; h *= 1099511628211ULL; }
    return h;
}

static inline int xform_pos(int p, int w, int t) {
    int r = p / w, c = p % w;
    if (t & 1) c = w - 1 - c;
    if (t & 2) r = w - 1 - r;
    if (t & 4) swap(r, c);
    return r * w + c;
}

static uint64_t canonical_wall_hash(int w, const vector<int>& walls) {
    vector<uint8_t> best;
    for (int t = 0; t < 8; ++t) {
        vector<uint8_t> tw;
        for (int p : walls) tw.push_back(uint8_t(xform_pos(p, w, t)));
        sort(tw.begin(), tw.end());
        if (best.empty() || tw < best) best = std::move(tw);
    }
    return hash_bytes(best);
}

static uint64_t canonical_board_hash(const Cand& c) {
    vector<uint8_t> best;
    for (int t = 0; t < 8; ++t) {
        vector<uint8_t> tw;
        for (int p : c.walls) tw.push_back(uint8_t(xform_pos(p, c.w, t)));
        sort(tw.begin(), tw.end());

        vector<pair<int, int>> sp, gp;
        for (int i = 0; i < c.n_colored; ++i) {
            sp.push_back({xform_pos(c.start_pos[i], c.w, t), c.colors[i]});
            gp.push_back({xform_pos(c.goal_pos[i], c.w, t), c.colors[i]});
        }
        sort(sp.begin(), sp.end());
        sort(gp.begin(), gp.end());
        array<int, 5> cmap; cmap.fill(-1);
        int nc = 0;
        for (auto& [pos, col] : sp) { if (cmap[col] == -1) cmap[col] = nc++; col = cmap[col]; }
        for (auto& [pos, col] : gp) col = cmap[col];
        sort(gp.begin(), gp.end());

        vector<uint8_t> cur;
        cur.push_back(uint8_t(c.w));
        cur.push_back(uint8_t(tw.size()));
        cur.insert(cur.end(), tw.begin(), tw.end());
        for (auto [pos, col] : sp) { cur.push_back(uint8_t(pos)); cur.push_back(uint8_t(col)); }
        for (auto [pos, col] : gp) { cur.push_back(uint8_t(pos)); cur.push_back(uint8_t(col)); }
        for (int i = c.n_colored; i < c.n_pawns; ++i) cur.push_back(uint8_t(xform_pos(c.start_pos[i], c.w, t)));
        if (best.empty() || cur < best) best = std::move(cur);
    }
    return hash_bytes(best);
}

static vector<int> make_wave_100(int min_opt, int max_opt) {
    vector<int> res(100);
    for (int i = 0; i < 100; ++i) {
        int wave = i / 10;
        int pos = i % 10;
        double peak = 0.24 + 0.76 * (double(wave) / 9.0);
        double floor_v = max(0.0, peak - 0.34);
        double norm = (wave == 0) ? (0.24 * double(pos) / 9.0) : (floor_v + (peak - floor_v) * (double(pos) / 9.0));
        int v = min_opt + int(round(norm * (max_opt - min_opt)));
        res[i] = max(min_opt, min(max_opt, v));
    }
    return res;
}

static void generate_book(const Spec& spec, mt19937& rng, unordered_set<uint64_t>& global_seen, vector<Cand>& out) {
    bool is_ice = (spec.mode == "ice");
    int w = spec.w;
    int n_cells = w * w;
    int n_colored = accumulate(spec.color_counts.begin(), spec.color_counts.end(), 0);
    int n_pawns = n_colored + spec.n_neutral;
    int bumper_idx = (spec.n_neutral > 0) ? (n_pawns - 1) : -1;
    bool check_ablation = (w <= 5);
    uint32_t cmask = (1u << (6 * n_colored)) - 1u;

    array<int, 5> base_colors{};
    vector<pair<int, int>> colored_groups, all_groups;
    int idx = 0;
    for (int c = 0; c < (int)spec.color_counts.size(); ++c) {
        int l = idx;
        for (int k = 0; k < spec.color_counts[c]; ++k) base_colors[idx++] = c;
        colored_groups.push_back({l, idx});
        all_groups.push_back({l, idx});
    }
    for (int k = 0; k < spec.n_neutral; ++k) {
        base_colors[idx] = -1;
        all_groups.push_back({idx, idx + 1});
        idx++;
    }

    unordered_map<int, int> needed;
    int max_needed = 0;
    for (int d : spec.opt_wave) { needed[d]++; max_needed = max(max_needed, d); }
    auto pool_target = [&](int d) { return max(needed[d] * 4, 14); };

    unordered_map<int, vector<Cand>> pool;
    unordered_set<uint64_t> local_seen;

    for (int trial = 0; trial < spec.search_trials; ++trial) {
        bool all_ok = true;
        for (auto& [d, cnt] : needed) if ((int)pool[d].size() < pool_target(d)) { all_ok = false; break; }
        if (all_ok) break;

        int nb = spec.min_blocks + int(rng() % (spec.max_blocks - spec.min_blocks + 1));
        vector<int> cells(n_cells);
        iota(cells.begin(), cells.end(), 0);
        shuffle(cells.begin(), cells.end(), rng);
        vector<uint8_t> walls(n_cells, 0);
        vector<int> wall_list;
        for (int i = 0; i < nb; ++i) { walls[cells[i]] = 1; wall_list.push_back(cells[i]); }
        sort(wall_list.begin(), wall_list.end());
        if (!is_clean_layout(w, walls)) continue;

        array<int, 5> spos{};
        for (int i = 0; i < n_pawns; ++i) spos[i] = cells[nb + i];
        for (auto [l, r] : all_groups) if (r - l > 1) sort(spos.begin() + l, spos.begin() + r);
        uint32_t start = pack6(spos, n_pawns, all_groups);

        // Full exact BFS
        unordered_map<uint32_t, int> dist, ways;
        dist.reserve(4096); ways.reserve(4096);
        queue<uint32_t> q;
        dist[start] = 0; ways[start] = 1; q.push(start);
        vector<uint32_t> all_nodes;
        bool capped = false;
        while (!q.empty()) {
            uint32_t u = q.front(); q.pop();
            all_nodes.push_back(u);
            if ((int)all_nodes.size() >= spec.bfs_state_cap) { capped = true; break; }
            int d = dist[u];
            for (int dir = 0; dir < 4; ++dir) {
                uint32_t v = do_step(is_ice, w, n_pawns, bumper_idx, all_groups, walls, u, dir).next_state;
                if (v == u) continue;
                auto it = dist.find(v);
                if (it == dist.end()) { dist[v] = d + 1; ways[v] = ways[u]; q.push(v); }
                else if (it->second == d + 1) ways[v] = min(1000, ways[v] + ways[u]);
            }
        }
        if (capped) continue;

        unordered_map<uint32_t, int> min_d;
        unordered_map<uint32_t, vector<uint32_t>> goals_at_d;
        for (uint32_t u : all_nodes) {
            uint32_t ck = u & cmask;
            int d = dist[u];
            auto it = min_d.find(ck);
            if (it == min_d.end() || d < it->second) { min_d[ck] = d; goals_at_d[ck] = {u}; }
            else if (d == it->second) goals_at_d[ck].push_back(u);
        }

        vector<vector<uint32_t>> goals_by_d(max_needed + 1);
        for (auto& [ck, d] : min_d) {
            if (d >= 3 && d <= max_needed && needed.count(d)) {
                int tw = 0;
                for (uint32_t gs : goals_at_d[ck]) tw += ways[gs];
                if (tw <= (d >= 5 ? 2 : 4)) goals_by_d[d].push_back(ck);
            }
        }

        unordered_map<uint32_t, vector<uint32_t>> rev;
        rev.reserve(all_nodes.size());
        for (uint32_t u : all_nodes) {
            for (int dir = 0; dir < 4; ++dir) {
                uint32_t v = do_step(is_ice, w, n_pawns, bumper_idx, all_groups, walls, u, dir).next_state;
                if (v != u) rev[v].push_back(u);
            }
        }

        unordered_map<uint32_t, int> dist_no_bumper;
        unordered_map<uint32_t, int> dist_frozen_bumper;
        if (spec.n_neutral > 0) {
            uint32_t snb = start & cmask;
            {
                queue<uint32_t> qnb;
                dist_no_bumper[snb] = 0; qnb.push(snb);
                while (!qnb.empty() && (int)dist_no_bumper.size() < 25000) {
                    uint32_t u = qnb.front(); qnb.pop();
                    int d = dist_no_bumper[u];
                    if (d >= max_needed) continue;
                    for (int dir = 0; dir < 4; ++dir) {
                        uint32_t v = do_step(is_ice, w, n_colored, -1, colored_groups, walls, u, dir).next_state;
                        if (v != u && !dist_no_bumper.count(v)) { dist_no_bumper[v] = d + 1; qnb.push(v); }
                    }
                }
            }
            {
                vector<uint8_t> frozen_walls = walls;
                for (int i = n_colored; i < n_pawns; ++i) frozen_walls[spos[i]] = 1;
                queue<uint32_t> qfb;
                dist_frozen_bumper[snb] = 0; qfb.push(snb);
                while (!qfb.empty() && (int)dist_frozen_bumper.size() < 25000) {
                    uint32_t u = qfb.front(); qfb.pop();
                    int d = dist_frozen_bumper[u];
                    if (d >= max_needed) continue;
                    for (int dir = 0; dir < 4; ++dir) {
                        uint32_t v = do_step(is_ice, w, n_colored, -1, colored_groups, frozen_walls, u, dir).next_state;
                        if (v != u && !dist_frozen_bumper.count(v)) { dist_frozen_bumper[v] = d + 1; qfb.push(v); }
                    }
                }
            }
        }

        for (int d = max_needed; d >= 3; --d) {
            if (!needed.count(d) || (int)pool[d].size() >= pool_target(d) || goals_by_d[d].empty()) continue;
            auto& gvec = goals_by_d[d];
            shuffle(gvec.begin(), gvec.end(), rng);
            int tries = min((int)gvec.size(), 4);
            int added = 0;
            for (int k = 0; k < tries && added < 1; ++k) {
                uint32_t ck = gvec[k];
                if (spec.n_neutral > 0) {
                    auto itnb = dist_no_bumper.find(ck);
                    if (itnb != dist_no_bumper.end() && itnb->second <= d) continue;
                    auto itfb = dist_frozen_bumper.find(ck);
                    if (itfb != dist_frozen_bumper.end() && itfb->second <= d) continue;
                }

                vector<vector<uint32_t>> layers(d + 1);
                for (uint32_t u : all_nodes) if (dist[u] <= d) layers[dist[u]].push_back(u);
                unordered_map<uint32_t, int> w2g;
                for (uint32_t gs : goals_at_d[ck]) w2g[gs] = 1;
                for (int dep = d - 1; dep >= 0; --dep) {
                    for (uint32_t u : layers[dep]) {
                        int sum = 0;
                        for (int dir = 0; dir < 4; ++dir) {
                            uint32_t v = do_step(is_ice, w, n_pawns, bumper_idx, all_groups, walls, u, dir).next_state;
                            if (w2g.count(v) && dist[v] == dep + 1) sum = min(1000, sum + w2g[v]);
                        }
                        if (sum > 0) w2g[u] = sum;
                    }
                }
                int n_paths = w2g[start];
                if (n_paths <= 0 || (d >= 5 && n_paths > 2)) continue;

                int first_opt = 0;
                for (int dir = 0; dir < 4; ++dir) {
                    uint32_t v = do_step(is_ice, w, n_pawns, bumper_idx, all_groups, walls, start, dir).next_state;
                    if (w2g.count(v) && dist[v] == 1) first_opt++;
                }
                if (d >= 6 && first_opt > 2) continue;

                int dn = 0, de = 0;
                for (int dep = 0; dep < d; ++dep) {
                    for (uint32_t u : layers[dep]) {
                        if (!w2g.count(u)) continue;
                        dn++;
                        for (int dir = 0; dir < 4; ++dir) {
                            uint32_t v = do_step(is_ice, w, n_pawns, bumper_idx, all_groups, walls, u, dir).next_state;
                            if (w2g.count(v) && dist[v] == dep + 1) de++;
                        }
                    }
                }
                double avg_br = dn ? double(de) / dn : 1.0;
                if (d >= 6 && avg_br > 1.25) continue;

                array<int, 5> gpos{};
                unpack6(ck, n_colored, gpos);
                uint32_t cur = start;
                string sol;
                int hits = 0, detr = 0, unpk = 0, shear = 0, slid_tot = 0;
                vector<uint8_t> trav(n_cells, 0), opt_b(n_cells, 0);
                vector<uint32_t> rep = {cur};

                for (int dep = 0; dep < d; ++dep) {
                    int cdir = -1; StepRes cinfo{};
                    for (int dir = 0; dir < 4; ++dir) {
                        auto info = do_step(is_ice, w, n_pawns, bumper_idx, all_groups, walls, cur, dir);
                        if (w2g.count(info.next_state) && dist[info.next_state] == dep + 1) {
                            cdir = dir;
                            cinfo = do_step(is_ice, w, n_pawns, bumper_idx, all_groups, walls, cur, dir, &trav, &opt_b);
                            break;
                        }
                    }
                    if (cdir == -1) { sol.clear(); break; }
                    if (min_manh(w, n_colored, colored_groups, gpos, cinfo.next_state) >
                        min_manh(w, n_colored, colored_groups, gpos, cur)) detr++;
                    if (count_seated(n_colored, colored_groups, gpos, cinfo.next_state) <
                        count_seated(n_colored, colored_groups, gpos, cur)) unpk = 1;
                    if (cinfo.moved_cnt > 0 && cinfo.blocked_cnt > 0) shear++;
                    hits += cinfo.special_hit;
                    slid_tot += cinfo.total_slid;
                    sol.push_back(DCH[cdir]);
                    cur = cinfo.next_state;
                    rep.push_back(cur);
                }
                if ((int)sol.size() != d) continue;
                if ((spec.n_neutral > 0 || is_ice) && hits == 0) continue;
                if (!is_ice && double(shear) / d < 0.45) continue;

                // Greedy baseline
                int greedy = 0;
                vector<uint8_t> gbump(n_cells, 0);
                {
                    uint32_t gs = start; unordered_set<uint32_t> gv; gv.insert(gs);
                    for (int step = 0; step < d + 5; ++step) {
                        int bsc = 1e9; uint32_t bns = gs; int bdir = -1; bool fnd = false;
                        for (int dir = 0; dir < 4; ++dir) {
                            auto info = do_step(is_ice, w, n_pawns, bumper_idx, all_groups, walls, gs, dir);
                            if ((info.next_state & cmask) == ck) { bns = info.next_state; bdir = dir; fnd = true; break; }
                            if (gv.count(info.next_state)) continue;
                            int sc = min_manh(w, n_colored, colored_groups, gpos, info.next_state) * 10 -
                                     count_seated(n_colored, colored_groups, gpos, info.next_state);
                            if (sc < bsc) { bsc = sc; bns = info.next_state; bdir = dir; fnd = true; }
                        }
                        if (!fnd) break;
                        do_step(is_ice, w, n_pawns, bumper_idx, all_groups, walls, gs, bdir, nullptr, &gbump);
                        gs = bns; gv.insert(gs);
                        if ((gs & cmask) == ck) { greedy = 1; break; }
                    }
                }
                if (d >= 5 && greedy) continue;

                // Exact zero-dead-end verification
                {
                    unordered_set<uint32_t> can_win;
                    can_win.reserve(all_nodes.size());
                    queue<uint32_t> rq;
                    for (uint32_t u : all_nodes) if ((u & cmask) == ck) { can_win.insert(u); rq.push(u); }
                    while (!rq.empty()) {
                        uint32_t v = rq.front(); rq.pop();
                        auto it = rev.find(v);
                        if (it == rev.end()) continue;
                        for (uint32_t u : it->second) if (!can_win.count(u)) { can_win.insert(u); rq.push(u); }
                    }
                    bool ok_dead = true;
                    for (int dep = 0; dep < d && ok_dead; ++dep) {
                        uint32_t u = rep[dep];
                        for (int dir = 0; dir < 4; ++dir) {
                            uint32_t v = do_step(is_ice, w, n_pawns, bumper_idx, all_groups, walls, u, dir).next_state;
                            if (v != u && !can_win.count(v)) { ok_dead = false; break; }
                        }
                    }
                    if (!ok_dead) continue;
                }

                int brk = 0, bar = 0, inrt = 0, rh = 0;
                if (check_ablation) {
                    vector<uint8_t> mod_w = walls;
                    for (int bpos : wall_list) {
                        mod_w[bpos] = 0;
                        int md = bfs_dist_colored(is_ice, w, n_pawns, n_colored, bumper_idx, all_groups, mod_w, start, ck, d, 25000);
                        mod_w[bpos] = 1;
                        if (md == -1) brk++;
                        else if (md < d) bar++;
                        else {
                            inrt++;
                            bool near = gbump[bpos] != 0;
                            if (!near) {
                                int br = bpos / w, bc = bpos % w;
                                for (int dir = 0; dir < 4; ++dir) {
                                    int nr = br + DR[dir], nc = bc + DC[dir];
                                    if (nr >= 0 && nr < w && nc >= 0 && nc < w && trav[nr * w + nc]) { near = true; break; }
                                }
                            }
                            if (near) rh++;
                        }
                    }
                    if (inrt > spec.max_inert || inrt > rh) continue;
                    if (d >= 4 && (brk + bar) == 0) continue;
                } else {
                    for (int bpos : wall_list) {
                        if (opt_b[bpos]) brk++;
                        else {
                            inrt++;
                            bool near = gbump[bpos] != 0;
                            if (!near) {
                                int br = bpos / w, bc = bpos % w;
                                for (int dir = 0; dir < 4; ++dir) {
                                    int nr = br + DR[dir], nc = bc + DC[dir];
                                    if (nr >= 0 && nr < w && nc >= 0 && nc < w && trav[nr * w + nc]) { near = true; break; }
                                }
                            }
                            if (near) rh++;
                        }
                    }
                    if (brk < 3) continue;
                }

                int open_g = 0;
                if (is_ice) {
                    for (int i = 0; i < n_colored; ++i) {
                        int r = gpos[i] / w, c = gpos[i] % w;
                        if (r > 0 && r < w - 1 && c > 0 && c < w - 1) {
                            bool aw = false;
                            for (int dir = 0; dir < 4; ++dir) if (walls[(r + DR[dir]) * w + (c + DC[dir])]) aw = true;
                            if (!aw) open_g++;
                        }
                    }
                }

                Cand cand;
                cand.w = w; cand.n_pawns = n_pawns; cand.n_colored = n_colored; cand.n_neutral = spec.n_neutral;
                cand.walls = wall_list; cand.colors = base_colors; cand.start_pos = spos; cand.goal_pos = gpos;
                cand.opt = d; cand.sol = sol; cand.n_paths = n_paths; cand.first_opt = first_opt;
                cand.avg_br = avg_br; cand.special_hits = hits; cand.open_goals = open_g;
                cand.detour = detr; cand.unpark = unpk; cand.brake = brk; cand.barrier = bar; cand.inert = inrt;

                double avg_sl = double(slid_tot) / max(1, d * n_pawns);
                double sc = (n_paths == 1 ? 3.5 : 1.0) + (first_opt == 1 ? 2.5 : 0.0)
                          + 3.0 * max(0.0, 2.0 - avg_br) + 2.0 * min(hits, 4) + 3.5 * min(open_g, 2)
                          + 1.6 * min(detr, 6) + (unpk ? 2.0 : 0.0)
                          + (is_ice ? 1.5 * min(2.5, avg_sl) : 0.0)
                          + 1.2 * min(brk, 4) + 1.0 * min(bar, 2) + 0.7 * min(rh, 2);
                cand.score = sc;
                cand.canon_hash = canonical_board_hash(cand);
                cand.wall_hash = canonical_wall_hash(w, wall_list);

                if (!global_seen.count(cand.canon_hash) && !local_seen.count(cand.canon_hash)) {
                    local_seen.insert(cand.canon_hash);
                    pool[d].push_back(std::move(cand));
                    added++;
                }
            }
        }
    }

    for (auto& [d, vec] : pool) {
        sort(vec.begin(), vec.end(), [](const Cand& a, const Cand& b) { return a.score > b.score; });
    }

    out.clear();
    unordered_map<uint64_t, int> wall_use;
    uint64_t prev_wall = 0;
    int pure_cnt = 0, rh_cnt = 0;

    for (int slot = 0; slot < (int)spec.opt_wave.size(); ++slot) {
        int td = spec.opt_wave[slot];
        int ad = td;
        if (pool[td].empty()) {
            for (int delta = 1; delta <= 4; ++delta) {
                if (!pool[td - delta].empty()) { ad = td - delta; break; }
                if (!pool[td + delta].empty()) { ad = td + delta; break; }
            }
        }
        auto& cvec = pool[ad];
        int bi = -1; double badj = -1e18;
        bool pref_rh = (rh_cnt <= pure_cnt) && (ad >= 5);
        for (int i = 0; i < (int)cvec.size(); ++i) {
            const auto& c = cvec[i];
            if (global_seen.count(c.canon_hash)) continue;
            double adj = c.score;
            if (c.wall_hash == prev_wall) adj -= 12.0;
            adj -= 8.0 * wall_use[c.wall_hash];
            if (check_ablation) {
                if (pref_rh && c.inert > 0) adj += 1.6;
                if (!pref_rh && c.inert == 0) adj += 1.6;
            }
            if (adj > badj) { badj = adj; bi = i; }
        }
        if (bi == -1) continue;
        Cand chosen = cvec[bi];
        cvec.erase(cvec.begin() + bi);
        global_seen.insert(chosen.canon_hash);
        wall_use[chosen.wall_hash]++;
        prev_wall = chosen.wall_hash;
        if (chosen.inert == 0) pure_cnt++; else rh_cnt++;
        out.push_back(std::move(chosen));
    }

    int n = max(1, (int)out.size());
    int min_o = 99, max_o = 0, uniq = 0, f1 = 0, og = 0;
    double avg_o = 0, avg_b = 0;
    for (const auto& c : out) {
        min_o = min(min_o, c.opt); max_o = max(max_o, c.opt);
        avg_o += c.opt; avg_b += c.walls.size();
        if (c.n_paths == 1) uniq++;
        if (c.first_opt == 1) f1++;
        if (c.open_goals > 0) og++;
    }
    cout << "Book " << setw(3) << spec.id << " (" << left << setw(24) << spec.name << right
         << " " << setw(7) << spec.mode << "): " << n << " lvls | opt=" << min_o << ".." << max_o
         << " (avg " << fixed << setprecision(1) << avg_o / n << ") | blk=" << avg_b / n
         << " | uniq=" << (100 * uniq / n) << "% 1st=1:" << (100 * f1 / n) << "%"
         << (is_ice ? (" | openG=" + to_string(100 * og / n) + "%") : "")
         << " | uWalls=" << wall_use.size() << "\n" << flush;
}

int main(int argc, char** argv) {
    string out_path = (argc > 1) ? argv[1] : "/tmp/new_books.json";
    vector<Spec> specs = {
        {9,   "classic", "classic-bumper-4", "4×4 · Neutral Bumper", "3 colors + 1 ○ brake",   4, {1,1,1},   1,  2,  4,  1, make_wave_100(5, 14), 7000, 35000},
        {10,  "classic", "classic-2p-7",     "7×7 · 2-Pawn",         "2 colors",               7, {1,1},     0, 10, 14, 99, make_wave_100(8, 18), 5500, 10000},
        {105, "ice",     "ice-4x4-4c",       "4×4 · 4 Colors",       "4 dots",                 4, {1,1,1,1}, 0,  2,  4,  1, make_wave_100(4, 13), 6500, 25000},
        {106, "ice",     "ice-5x5-1c",       "5×5 · 1 Color",        "4 dots",                 5, {4},       0,  3,  6,  2, make_wave_100(4, 13), 6500, 15000},
        {107, "ice",     "ice-bumper-5",     "5×5 · Neutral Bumper", "3 colors + 1 ○ catcher", 5, {1,1,1},   1,  3,  5,  2, make_wave_100(5, 14), 7000, 25000},
        {108, "ice",     "ice-2p-7",         "7×7 · 2-Pawn",         "2 colors",               7, {1,1},     0,  8, 12, 99, make_wave_100(6, 15), 7000,  8000},
    };

    mt19937 rng(20261225);
    unordered_set<uint64_t> global_seen;
    vector<vector<Cand>> all_books(specs.size());
    for (size_t i = 0; i < specs.size(); ++i) generate_book(specs[i], rng, global_seen, all_books[i]);

    ofstream out(out_path);
    out << "{\n  \"books\": [\n";
    for (size_t bi = 0; bi < specs.size(); ++bi) {
        const auto& b = specs[bi];
        const auto& lvls = all_books[bi];
        out << "    {\"id\":" << b.id << ",\"mode\":\"" << b.mode << "\",\"slug\":\"" << b.slug
            << "\",\"name\":\"" << b.name << "\",\"subtitle\":\"" << b.subtitle
            << "\",\"size\":" << b.w << ",\"colors\":" << b.color_counts.size() << ",\"levels\":[\n";
        for (size_t li = 0; li < lvls.size(); ++li) {
            const auto& c = lvls[li];
            out << "      {\"id\":" << (li + 1) << ",\"size\":" << c.w << ",\"opt\":" << c.opt
                << ",\"solution\":\"" << c.sol << "\",\"walls\":[";
            for (size_t k = 0; k < c.walls.size(); ++k) { if (k) out << ","; out << c.walls[k]; }
            out << "],\"pawns\":[";
            for (int k = 0; k < c.n_pawns; ++k) { if (k) out << ","; out << "[" << c.colors[k] << "," << c.start_pos[k] << "]"; }
            out << "],\"goals\":[";
            for (int k = 0; k < c.n_colored; ++k) { if (k) out << ","; out << "[" << c.colors[k] << "," << c.goal_pos[k] << "]"; }
            out << "],\"meta\":{\"paths\":" << c.n_paths << ",\"detour\":" << c.detour
                << ",\"pawnShear\":" << c.special_hits << ",\"brake\":" << c.brake
                << ",\"barrier\":" << c.barrier << ",\"inert\":" << c.inert
                << ",\"unpark\":" << c.unpark << ",\"openGoals\":" << c.open_goals
                << ",\"score\":" << fixed << setprecision(1) << c.score
                << "}}" << (li + 1 < lvls.size() ? "," : "") << "\n";
        }
        out << "    ]}" << (bi + 1 < specs.size() ? "," : "") << "\n";
    }
    out << "  ]\n}\n";
    cout << "\nWrote " << out_path << " (" << global_seen.size() << " new puzzles)\n";
    return 0;
}
